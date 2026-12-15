"""Internal endpoints for the notices that students send."""

from typing import Annotated, Literal

from data_access_sqlite import ConfigurationError, PersistenceError
from data_access_sqlite.student_notices import (
    StudentNotice,
    add_student_notice,
    list_student_notices_by_course,
    list_student_notices_by_student,
)
from flask import Blueprint, Response, current_app, jsonify, request
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)
from pydantic.alias_generators import to_camel
from werkzeug.exceptions import HTTPException

from api_sqlite.service_auth import require_service_token

student_notices_blueprint = Blueprint("student_notices", __name__)
student_notices_blueprint.before_request(require_service_token)

NonBlankString = Annotated[str, StringConstraints(pattern=r"\S")]
UuidV4 = Annotated[
    str,
    StringConstraints(
        pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-"
        r"[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$"
    ),
]
CalendarDate = Annotated[str, StringConstraints(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")]
ClockTime = Annotated[str, StringConstraints(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")]
# Un único formato en UTC: los avisos se ordenan por este texto.
UtcInstant = Annotated[
    str,
    StringConstraints(
        pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$"
    ),
]


class StudentNoticeModel(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", alias_generator=to_camel)


class StudentNoticeWrite(StudentNoticeModel):
    id: UuidV4
    course_id: NonBlankString
    student_id: NonBlankString
    kind: Literal["late", "absence"]
    date: CalendarDate
    arrival_time: ClockTime | None
    reason: str | None
    created_at: UtcInstant

    @model_validator(mode="after")
    def arrival_time_only_when_late(self) -> "StudentNoticeWrite":
        if (self.kind == "late") != (self.arrival_time is not None):
            raise ValueError("arrivalTime goes with a late notice only")
        return self


class StudentNoticeLookup(StudentNoticeModel):
    student_id: NonBlankString


class CourseNoticesQuery(StudentNoticeModel):
    course_id: Annotated[list[NonBlankString], Field(min_length=1, max_length=1)]


def _error(code: str, status: int) -> Response:
    response = jsonify({"error": code})
    response.status_code = status
    return response


def _notice_json(notice: StudentNotice) -> dict[str, object]:
    return {to_camel(field): value for field, value in notice.items()}


@student_notices_blueprint.after_request
def prevent_caching(response: Response) -> Response:
    response.headers["Cache-Control"] = "no-store"
    return response


@student_notices_blueprint.errorhandler(ConfigurationError)
@student_notices_blueprint.errorhandler(PersistenceError)
def notices_database_unavailable(
    error: ConfigurationError | PersistenceError,
) -> Response:
    current_app.logger.error("SQLite student notices unavailable: código %s", error.id)
    return _error("database unavailable", 503)


@student_notices_blueprint.errorhandler(Exception)
def unexpected_notices_error(error: Exception) -> Response:
    # El log por defecto de Flask escribiría el mensaje, que puede llevar datos del aviso.
    if isinstance(error, HTTPException) and error.code is not None and error.code < 500:
        return _error("invalid_request", error.code)
    current_app.logger.error("SQLite student notices error: código internal_error")
    return _error("internal_error", 500)


@student_notices_blueprint.post("/student-notices")
def post_student_notice():
    try:
        write = StudentNoticeWrite.model_validate(request.get_json(silent=True))
    except ValidationError:
        return _error("invalid student notice", 400)
    added = add_student_notice(write.model_dump())
    return jsonify(_notice_json(added.notice)), 201 if added.created else 200


@student_notices_blueprint.get("/student-notices")
def get_course_notices():
    try:
        params = CourseNoticesQuery.model_validate(request.args.to_dict(flat=False))
    except ValidationError:
        return _error("invalid course id", 400)
    notices = list_student_notices_by_course({"course_id": params.course_id[0]})
    return jsonify([_notice_json(notice) for notice in notices])


# El alumno va en el cuerpo para que no aparezca en la URL ni en el log de acceso.
@student_notices_blueprint.post("/student-notices/lookup")
def get_student_notices():
    try:
        lookup = StudentNoticeLookup.model_validate(request.get_json(silent=True))
    except ValidationError:
        return _error("invalid student id", 400)
    notices = list_student_notices_by_student({"student_id": lookup.student_id})
    return jsonify([_notice_json(notice) for notice in notices])
