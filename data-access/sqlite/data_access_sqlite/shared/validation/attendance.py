from datetime import datetime
from typing import Literal

from atempo_errors import ValidationError

from data_access_sqlite.shared.errors import ErrorLabel, fail
from data_access_sqlite.shared.validation.assert_values import assert_instant


def assert_check_in_in_stored_session(
    checked_in_at: str | None,
    start_at: object,
    end_at: object,
) -> None:
    if checked_in_at is None:
        return
    instant = assert_instant(checked_in_at, "attendance.checked_in_at")
    start = _read_stored_instant(start_at, "session.start_at", "session")
    end = _read_stored_instant(end_at, "session.end_at", "session")
    _assert_in_session_window(instant, start, end)


def assert_stored_check_in_in_session(
    checked_in_at: object,
    start_at: str,
    end_at: str,
) -> None:
    if checked_in_at is None:
        return
    instant = _read_stored_instant(
        checked_in_at, "attendance.checked_in_at", "attendance"
    )
    start = assert_instant(start_at, "session.start_at")
    end = assert_instant(end_at, "session.end_at")
    _assert_in_session_window(instant, start, end)


def _read_stored_instant(
    value: object,
    label: ErrorLabel,
    entity: Literal["session", "attendance"],
) -> datetime:
    try:
        return assert_instant(value, label)
    except ValidationError as error:
        fail(entity, "unreadable_row", cause=error)


def _assert_in_session_window(
    instant: datetime, start: datetime, end: datetime
) -> None:
    if instant < start or instant > end:
        fail("attendance.checked_in_at", "window")
