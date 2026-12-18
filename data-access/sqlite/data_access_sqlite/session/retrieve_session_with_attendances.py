from typing import TypedDict

from data_access_sqlite.shared.types.attendance import Attendance
from data_access_sqlite.shared.types.session import Session
from data_access_sqlite.shared.validation.assert_values import read_input_uuid
from data_access_sqlite.sqlite.executors.attendance import (
    retrieve_all_attendances_by_session_id,
)
from data_access_sqlite.sqlite.executors.session import find_session_by_id
from data_access_sqlite.sqlite.pool import SqliteQuery, with_transaction
from data_access_sqlite.sqlite.rows.attendance import attendance_from_row
from data_access_sqlite.sqlite.rows.session import session_from_row


class RetrieveSessionWithAttendancesInput(TypedDict):
    id: str


class RetrieveSessionWithAttendancesOutput(TypedDict):
    session: Session | None
    attendances: list[Attendance]


def retrieve_session_with_attendances(
    input: RetrieveSessionWithAttendancesInput,
) -> RetrieveSessionWithAttendancesOutput:
    session_id = read_input_uuid(input, "id", "session.id")

    def run(tx: SqliteQuery) -> RetrieveSessionWithAttendancesOutput:
        session_row = find_session_by_id(session_id, tx)
        if session_row is None:
            return {"session": None, "attendances": []}

        attendance_rows = retrieve_all_attendances_by_session_id(session_id, tx)
        return {
            "session": session_from_row(session_row),
            "attendances": [attendance_from_row(row) for row in attendance_rows],
        }

    return with_transaction(run, immediate=False)
