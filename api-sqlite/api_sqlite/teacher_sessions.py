"""Internal endpoints for the teacher panel's session state."""

from typing import Annotated, Literal

from data_access_sqlite import ConfigurationError, ConflictError, PersistenceError
from data_access_sqlite.teacher_sessions import (
    StoredTeacherSession,
    find_check_in_receipt,
    find_first_open_teacher_session,
    find_teacher_session,
    list_teacher_session_attendances,
    list_teacher_session_states,
    save_teacher_session,
    cancel_teacher_session_opening,
)
from flask import Blueprint, current_app, jsonify, request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from pydantic.alias_generators import to_camel

from api_sqlite.service_auth import require_service_token

teacher_sessions_blueprint = Blueprint("teacher_sessions", __name__)

NonEmptyString = Annotated[str, StringConstraints(min_length=1)]
NonBlankString = Annotated[str, StringConstraints(pattern=r"\S")]
Revision = Annotated[int, Field(ge=0, lt=2**53 - 1)]


class TeacherSessionModel(BaseModel):
    model_config = ConfigDict(
        strict=True, extra="forbid", alias_generator=to_camel, allow_inf_nan=False
    )


class ClassSession(TeacherSessionModel):
    id: NonEmptyString
    course_id: str
    course_name: str
    starts_at: str
    ends_at: str
    room: str
    state: Literal["scheduled", "open", "closed", "cancelled"]
    late_minutes: int | float


class AttendanceRecord(TeacherSessionModel):
    student_id: str
    name: str
    status: Literal["pending", "present", "late", "absent"]
    checked_in_at: str | None
    updated_by: str | None
    updated_at: str | None
    reason: str | None


class CheckInReceipt(TeacherSessionModel):
    status: Literal["present", "late"]
    checked_in_at: NonEmptyString
    updated_at: NonEmptyString


class CheckInReceiptWrite(CheckInReceipt):
    student_id: NonEmptyString
    attempt_id: NonEmptyString


class CheckInReceiptLookup(TeacherSessionModel):
    student_id: NonEmptyString
    attempt_id: NonEmptyString
    session_id: NonEmptyString | None = None


class ExpectedTeacherSessionState(TeacherSessionModel):
    session_id: NonEmptyString
    state: Literal["scheduled", "open", "closed", "cancelled"]
    opened_at: int | None
    closed_at: int | None = None


class TeacherSessionWrite(TeacherSessionModel):
    revision: Revision | None
    session: ClassSession
    opened_at: int | None
    closed_at: int | None = None
    records: list[AttendanceRecord]
    receipt: CheckInReceiptWrite | None = None
    generation: Revision | None = None
    expected_states: list[ExpectedTeacherSessionState] | None = None


class CancelOpening(TeacherSessionModel):
    generation: Revision


class TeacherSessionAttendancesQuery(TeacherSessionModel):
    student_id: Annotated[list[NonBlankString], Field(min_length=1, max_length=1)]


def _session_response(stored: StoredTeacherSession):
    return jsonify({**stored.payload, "revision": stored.revision})


@teacher_sessions_blueprint.before_request
def authorize_teacher_sessions():
    return require_service_token()


@teacher_sessions_blueprint.errorhandler(ConfigurationError)
@teacher_sessions_blueprint.errorhandler(PersistenceError)
def database_unavailable(error: ConfigurationError | PersistenceError):
    current_app.logger.error("SQLite teacher sessions unavailable: código %s", error.id)
    return jsonify({"error": "database unavailable"}), 503


@teacher_sessions_blueprint.get("/teacher-sessions/attendances/by-student")
def get_teacher_session_attendances_by_student():
    try:
        params = TeacherSessionAttendancesQuery.model_validate(
            request.args.to_dict(flat=False)
        )
    except ValidationError:
        return jsonify({"error": "invalid student id"}), 400

    attendances = list_teacher_session_attendances({"student_id": params.student_id[0]})
    return jsonify(
        [
            {
                "sessionId": attendance.session_id,
                "startsAt": attendance.starts_at,
                "checkedInAt": attendance.checked_in_at,
                "status": attendance.status,
            }
            for attendance in attendances
        ]
    )


@teacher_sessions_blueprint.post("/teacher-sessions/check-in-receipts/lookup")
def get_check_in_receipt():
    try:
        lookup = CheckInReceiptLookup.model_validate(request.get_json(silent=True))
    except ValidationError:
        return jsonify({"error": "invalid receipt lookup"}), 400
    receipt = find_check_in_receipt(lookup.model_dump())
    if receipt is None:
        return jsonify(None)
    return jsonify({
        "sessionId": receipt["session_id"],
        "startsAt": receipt["starts_at"],
        "status": receipt["status"],
        "checkedInAt": receipt["checked_in_at"],
        "updatedAt": receipt["updated_at"],
    })


@teacher_sessions_blueprint.get("/teacher-sessions/states")
def get_teacher_session_states():
    states = list_teacher_session_states(open_only=request.args.get("state") == "open")
    return jsonify([
        {
            "sessionId": item.session_id,
            "state": item.state,
            "openedAt": item.opened_at,
            **({"closedAt": item.closed_at} if item.closed_at is not None else {}),
        }
        for item in states
    ])


@teacher_sessions_blueprint.get("/teacher-sessions/open")
def get_first_open_teacher_session():
    stored = find_first_open_teacher_session(course_id=request.args.get("courseId"))
    if stored is None:
        return jsonify(None)
    return _session_response(stored)


@teacher_sessions_blueprint.get("/teacher-sessions/<session_id>")
def get_teacher_session(session_id: str):
    stored = find_teacher_session({"session_id": session_id})
    if stored is None:
        return jsonify({"error": "teacher session not found"}), 404
    return _session_response(stored)


@teacher_sessions_blueprint.put("/teacher-sessions/<session_id>")
def put_teacher_session(session_id: str):
    try:
        write = TeacherSessionWrite.model_validate(request.get_json(silent=True))
    except ValidationError:
        return jsonify({"error": "invalid teacher session"}), 400
    if write.session.id != session_id or session_id in {"open", "states"}:
        return jsonify({"error": "invalid teacher session id"}), 400

    payload = write.model_dump(by_alias=True, exclude={"revision", "receipt", "generation", "expected_states"})
    if payload.get("closedAt") is None:
        payload.pop("closedAt", None)
    try:
        stored = save_teacher_session(
            {
                "session_id": session_id,
                "state": write.session.state,
                "revision": write.revision,
                "payload": payload,
                "receipt": write.receipt.model_dump() if write.receipt else None,
                "generation": write.generation,
                "expected_states": (
                    [state.model_dump() for state in write.expected_states]
                    if write.expected_states is not None else None
                ),
            }
        )
    except ConflictError:
        return jsonify({"error": "teacher session revision conflict"}), 409
    return _session_response(stored)


@teacher_sessions_blueprint.post("/teacher-sessions/<session_id>/cancel-opening")
def cancel_opening(session_id: str):
    try:
        command = CancelOpening.model_validate(request.get_json(silent=True))
    except ValidationError:
        return jsonify({"error": "invalid generation"}), 400
    return jsonify({"cancelled": cancel_teacher_session_opening(session_id, command.generation)})
