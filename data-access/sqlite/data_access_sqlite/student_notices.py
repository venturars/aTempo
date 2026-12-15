"""Persistence for the late and absence notices that students send."""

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
from data_access_sqlite.sqlite.queries.student_notices import (
    CREATE_STUDENT_NOTICES,
    GET_STUDENT_NOTICE,
    INSERT_STUDENT_NOTICE,
    LIST_STUDENT_NOTICES_BY_COURSE,
    LIST_STUDENT_NOTICES_BY_STUDENT,
)


class StudentNotice(TypedDict):
    id: str
    course_id: str
    student_id: str
    kind: str
    date: str
    arrival_time: str | None
    reason: str | None
    created_at: str


class ListStudentNoticesByCourseInput(TypedDict):
    course_id: str


class ListStudentNoticesByStudentInput(TypedDict):
    student_id: str


@dataclass(frozen=True)
class AddedStudentNotice:
    notice: StudentNotice
    created: bool


def _student_notice_from_row(row: SqliteRow) -> StudentNotice:
    notice_id = row["id"]
    course_id = row["course_id"]
    student_id = row["student_id"]
    kind = row["kind"]
    date = row["date"]
    arrival_time = row["arrival_time"]
    reason = row["reason"]
    created_at = row["created_at"]
    if (
        not isinstance(notice_id, str)
        or not isinstance(course_id, str)
        or not isinstance(student_id, str)
        or not isinstance(kind, str)
        or not isinstance(date, str)
        or (arrival_time is not None and not isinstance(arrival_time, str))
        or (reason is not None and not isinstance(reason, str))
        or not isinstance(created_at, str)
    ):
        fail("sqlite", "unmapped")
    return {
        "id": notice_id,
        "course_id": course_id,
        "student_id": student_id,
        "kind": kind,
        "date": date,
        "arrival_time": arrival_time,
        "reason": reason,
        "created_at": created_at,
    }


def add_student_notice(input: StudentNotice) -> AddedStudentNotice:
    """Store a notice, or return the one already stored with the same id."""

    def write(run: SqliteQuery) -> AddedStudentNotice:
        run(CREATE_STUDENT_NOTICES)
        created = run(INSERT_STUDENT_NOTICE, {**input}).rowcount == 1
        row = run(GET_STUDENT_NOTICE, {"id": input["id"]}).rows[0]
        return AddedStudentNotice(_student_notice_from_row(row), created)

    return with_transaction(write)


def _list_student_notices(statement: str, params: SqliteParams) -> list[StudentNotice]:
    query(CREATE_STUDENT_NOTICES)
    rows = query(statement, params).rows
    return [_student_notice_from_row(row) for row in rows]


def list_student_notices_by_course(
    input: ListStudentNoticesByCourseInput,
) -> list[StudentNotice]:
    return _list_student_notices(
        LIST_STUDENT_NOTICES_BY_COURSE, {"course_id": input["course_id"]}
    )


def list_student_notices_by_student(
    input: ListStudentNoticesByStudentInput,
) -> list[StudentNotice]:
    return _list_student_notices(
        LIST_STUDENT_NOTICES_BY_STUDENT, {"student_id": input["student_id"]}
    )
