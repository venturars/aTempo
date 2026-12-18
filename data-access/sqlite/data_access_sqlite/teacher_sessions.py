"""Persistence for the teacher panel's session and its attendance records."""

import json
from dataclasses import dataclass
from typing import NotRequired, TypedDict

from data_access_sqlite.shared.errors import fail
from data_access_sqlite.sqlite.pool import (
    SqliteParams,
    SqliteQuery,
    SqliteRow,
    query,
    with_transaction,
)
from data_access_sqlite.sqlite.queries.teacher_sessions import (
    CHECK_IN_RECEIPTS_EXIST,
    CREATE_CHECK_IN_RECEIPTS,
    CREATE_TEACHER_SESSIONS,
    GET_CHECK_IN_RECEIPT,
    GET_FIRST_OPEN_TEACHER_SESSION,
    GET_TEACHER_SESSION,
    INSERT_CHECK_IN_RECEIPT,
    INSERT_TEACHER_SESSION,
    LIST_TEACHER_SESSION_ATTENDANCES,
    LIST_TEACHER_SESSION_STATES,
    UPDATE_TEACHER_SESSION,
)


@dataclass(frozen=True)
class StoredTeacherSession:
    revision: int
    payload: dict[str, object]


@dataclass(frozen=True)
class TeacherSessionState:
    session_id: str
    state: str
    opened_at: int | None
    closed_at: int | None = None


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


class FindCheckInReceiptInput(TypedDict):
    student_id: str
    attempt_id: str
    session_id: str | None


class CheckInReceipt(TypedDict):
    status: str
    checked_in_at: str
    updated_at: str


class StoredCheckInReceipt(CheckInReceipt):
    session_id: str
    starts_at: str


class CheckInReceiptWrite(CheckInReceipt):
    student_id: str
    attempt_id: str


class ExpectedTeacherSessionState(TypedDict):
    session_id: str
    state: str
    opened_at: int | None
    closed_at: int | None


class SaveTeacherSessionInput(TypedDict):
    session_id: str
    state: str
    revision: int | None
    payload: dict[str, object]
    receipt: NotRequired[CheckInReceiptWrite | None]
    generation: NotRequired[int | None]
    expected_states: NotRequired[list[ExpectedTeacherSessionState] | None]


_CREATE_ATTENDANCE_FENCES = """CREATE TABLE IF NOT EXISTS attendance_fences (
    session_id TEXT PRIMARY KEY, generation INTEGER NOT NULL
)"""


def cancel_teacher_session_opening(session_id: str, generation: int) -> bool:
    """Fence a failed opening only if no session has been persisted."""

    def cancel(run: SqliteQuery) -> bool:
        run(CREATE_TEACHER_SESSIONS)
        run(_CREATE_ATTENDANCE_FENCES)
        if run(GET_TEACHER_SESSION, {"id": session_id}).rows:
            return False
        run(
            """INSERT INTO attendance_fences (session_id, generation)
            VALUES (:id, :generation) ON CONFLICT(session_id) DO UPDATE SET
            generation = MAX(generation, excluded.generation)""",
            {"id": session_id, "generation": generation},
        )
        return True

    return with_transaction(cancel)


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


def find_first_open_teacher_session(
    course_id: str | None = None,
) -> StoredTeacherSession | None:
    return _read_teacher_session(GET_FIRST_OPEN_TEACHER_SESSION, {"course_id": course_id})


def list_teacher_session_states(open_only: bool) -> list[TeacherSessionState]:
    query(CREATE_TEACHER_SESSIONS)
    rows = query(LIST_TEACHER_SESSION_STATES, {"open_only": int(open_only)}).rows
    states = []
    for row in rows:
        session_id, state = row["id"], row["state"]
        opened_at, closed_at = row["opened_at"], row["closed_at"]
        if (
            not isinstance(session_id, str)
            or not isinstance(state, str)
            or (opened_at is not None and not isinstance(opened_at, int))
            or (closed_at is not None and not isinstance(closed_at, int))
        ):
            fail("sqlite", "unmapped")
        states.append(TeacherSessionState(session_id, state, opened_at, closed_at))
    return states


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


def find_check_in_receipt(input: FindCheckInReceiptInput) -> StoredCheckInReceipt | None:
    # Antes del primer fichaje con recibo, incluso una base antigua puede estar sin tabla.
    if not query(CHECK_IN_RECEIPTS_EXIST).rows:
        return None
    rows = query(GET_CHECK_IN_RECEIPT, {**input}).rows
    if not rows:
        return None
    row = rows[0]
    session_id = row["session_id"]
    starts_at = row["starts_at"]
    status = row["status"]
    checked_in_at = row["checked_in_at"]
    updated_at = row["updated_at"]
    if (
        not isinstance(session_id, str)
        or not isinstance(starts_at, str)
        or not isinstance(status, str)
        or not isinstance(checked_in_at, str)
        or not isinstance(updated_at, str)
    ):
        fail("sqlite", "unmapped")
    return {
        "session_id": session_id,
        "starts_at": starts_at,
        "status": status,
        "checked_in_at": checked_in_at,
        "updated_at": updated_at,
    }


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

    def write(run: SqliteQuery) -> None:
        run(CREATE_TEACHER_SESSIONS)
        expected_states = input.get("expected_states")
        if expected_states is not None:
            rows = run(LIST_TEACHER_SESSION_STATES, {"open_only": 0}).rows
            actual = sorted(
                (row["id"], row["state"], row["opened_at"], row["closed_at"])
                for row in rows
            )
            expected = sorted(
                (item["session_id"], item["state"], item["opened_at"], item["closed_at"])
                for item in expected_states
            )
            if actual != expected:
                fail("teacher_session.revision", "stale")
        if revision is None:
            run(_CREATE_ATTENDANCE_FENCES)
            fence = run(
                "SELECT generation FROM attendance_fences WHERE session_id = :id",
                {"id": input["session_id"]},
            ).rows
            generation = input.get("generation")
            if fence:
                fenced = fence[0]["generation"]
                if not isinstance(fenced, int):
                    fail("sqlite", "unmapped")
                if generation is None or generation <= fenced:
                    fail("teacher_session.revision", "stale")
        if run(statement, params).rowcount != 1:
            fail("teacher_session.revision", "stale")
        receipt = input.get("receipt")
        if receipt is not None:
            run(CREATE_CHECK_IN_RECEIPTS)
            receipt_params: SqliteParams = {**receipt, "session_id": input["session_id"]}
            if run(INSERT_CHECK_IN_RECEIPT, receipt_params).rowcount != 1:
                fail("teacher_session.revision", "stale")

    with_transaction(write)
    return StoredTeacherSession(next_revision, payload)
