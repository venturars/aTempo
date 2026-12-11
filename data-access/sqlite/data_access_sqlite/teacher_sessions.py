"""Persistence for the teacher panel's session and its attendance records."""

import json
from dataclasses import dataclass
from typing import TypedDict

from data_access_sqlite.shared.errors import fail
from data_access_sqlite.sqlite.pool import (
    SqliteParams,
    SqliteQuery,
    SqliteRow,
    query,
    with_transaction,
)
from data_access_sqlite.sqlite.queries.teacher_sessions import (
    CREATE_TEACHER_SESSIONS,
    GET_FIRST_OPEN_TEACHER_SESSION,
    GET_TEACHER_SESSION,
    INSERT_TEACHER_SESSION,
    LIST_TEACHER_SESSION_ATTENDANCES,
    UPDATE_TEACHER_SESSION,
)


@dataclass(frozen=True)
class StoredTeacherSession:
    revision: int
    payload: dict[str, object]


@dataclass(frozen=True)
class TeacherSessionAttendance:
    session_id: str
    starts_at: str
    checked_in_at: str | None
    status: str


class FindTeacherSessionInput(TypedDict):
    session_id: str


class ListTeacherSessionAttendancesInput(TypedDict):
    student_id: str


class SaveTeacherSessionInput(TypedDict):
    session_id: str
    state: str
    revision: int | None
    payload: dict[str, object]


def _read_teacher_session(
    statement: str, params: SqliteParams | None = None
) -> StoredTeacherSession | None:
    query(CREATE_TEACHER_SESSIONS)
    rows = query(statement, params).rows
    if not rows:
        return None

    row = rows[0]
    revision = row["revision"]
    payload = row["payload"]
    if not isinstance(revision, int) or not isinstance(payload, str):
        fail("sqlite", "unmapped")
    try:
        decoded = json.loads(payload)
    except ValueError as error:
        fail("sqlite", "unmapped", cause=error)
    if not isinstance(decoded, dict):
        fail("sqlite", "unmapped")
    return StoredTeacherSession(revision, decoded)


def find_teacher_session(input: FindTeacherSessionInput) -> StoredTeacherSession | None:
    return _read_teacher_session(GET_TEACHER_SESSION, {"id": input["session_id"]})


def find_first_open_teacher_session() -> StoredTeacherSession | None:
    return _read_teacher_session(GET_FIRST_OPEN_TEACHER_SESSION)


def _teacher_session_attendance_from_row(row: SqliteRow) -> TeacherSessionAttendance:
    session_id = row["session_id"]
    starts_at = row["starts_at"]
    checked_in_at = row["checked_in_at"]
    status = row["status"]
    if (
        not isinstance(session_id, str)
        or not isinstance(starts_at, str)
        or (checked_in_at is not None and not isinstance(checked_in_at, str))
        or not isinstance(status, str)
        or status not in ("pending", "present", "late", "absent")
    ):
        fail("sqlite", "unmapped")
    return TeacherSessionAttendance(session_id, starts_at, checked_in_at, status)


def list_teacher_session_attendances(
    input: ListTeacherSessionAttendancesInput,
) -> list[TeacherSessionAttendance]:
    query(CREATE_TEACHER_SESSIONS)
    rows = query(
        LIST_TEACHER_SESSION_ATTENDANCES, {"student_id": input["student_id"]}
    ).rows
    return [_teacher_session_attendance_from_row(row) for row in rows]


def save_teacher_session(input: SaveTeacherSessionInput) -> StoredTeacherSession:
    """Insert a session or replace it when the stored revision matches."""
    revision = input["revision"]
    payload = input["payload"]
    next_revision = 1 if revision is None else revision + 1
    params: SqliteParams = {
        "id": input["session_id"],
        "state": input["state"],
        "next_revision": next_revision,
        "payload": json.dumps(payload),
    }
    if revision is None:
        statement = INSERT_TEACHER_SESSION
    else:
        statement = UPDATE_TEACHER_SESSION
        params["revision"] = revision

    def write(run: SqliteQuery) -> int:
        run(CREATE_TEACHER_SESSIONS)
        return run(statement, params).rowcount

    if with_transaction(write) != 1:
        fail("teacher_session.revision", "stale")
    return StoredTeacherSession(next_revision, payload)
