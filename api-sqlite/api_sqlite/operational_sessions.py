"""Internal HTTP interface to the operational session and attendance records."""

import re
from hmac import compare_digest
from logging import LogRecord
from urllib.parse import unquote, urlsplit

from data_access_sqlite import (
    Attendance,
    ConfigurationError,
    ConflictError,
    NotFoundError,
    PersistenceError,
    Session,
    SessionCreate,
    ValidationError,
    add_attendance,
    add_session,
    retrieve_all_attendances,
    retrieve_all_sessions,
    retrieve_all_sessions_by_course,
    retrieve_all_sessions_by_professor,
    retrieve_session_with_attendances,
    update_attendance,
    update_session,
    validate_model,
)
from flasgger import swag_from
from flask import Blueprint, Response, current_app, jsonify, request, url_for
from werkzeug.exceptions import HTTPException

operational_sessions_blueprint = Blueprint("operational_sessions", __name__)

SESSION_FIELDS = frozenset(SessionCreate.model_fields)
ATTENDANCE_CREATE_FIELDS = frozenset(Attendance.model_fields) - {"session_id"}
ATTENDANCE_UPDATE_FIELDS = ATTENDANCE_CREATE_FIELDS - {"student_id"}
BEARER_TOKEN = re.compile(r"[A-Za-z0-9._~+/-]+=*")


def redact_operational_access_log(record: LogRecord) -> bool:
    """Keep Werkzeug's request status and omit operational URLs."""
    # Werkzeug supplies the request line, status and size as separate arguments.
    if not isinstance(record.msg, str) or not record.msg.endswith('"%s" %s %s'):
        return True
    if not isinstance(record.args, tuple) or len(record.args) != 3:
        return True

    request_line, status, size = record.args
    parts = request_line.split(maxsplit=2)
    if len(parts) < 2:
        return True
    try:
        path = unquote(urlsplit(parts[1]).path)
    except ValueError:
        return True
    collection = path.lstrip("/").partition("/")[0]
    if collection in {"sessions", "attendances"}:
        record.args = (f"/{collection} [redacted]", status, size)
    return True


def _error(code: str, status: int) -> Response:
    response = jsonify({"error": code})
    response.status_code = status
    return response


@operational_sessions_blueprint.before_request
def require_service_token() -> Response | None:
    configured = current_app.config.get("ATEMPO_SQLITE_SERVICE_TOKEN")
    if not isinstance(configured, str) or not BEARER_TOKEN.fullmatch(configured):
        return _error("service_unavailable", 503)

    scheme, _, credential = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not compare_digest(
        credential.lstrip(" ").encode(), configured.encode()
    ):
        response = _error("unauthorized", 401)
        response.headers["WWW-Authenticate"] = "Bearer"
        return response
    return None


@operational_sessions_blueprint.before_request
def reject_extra_query_parameters() -> Response | None:
    if request.endpoint != "operational_sessions.list_sessions" and request.args:
        return _error("invalid_request", 400)
    return None


@operational_sessions_blueprint.after_request
def prevent_caching(response: Response) -> Response:
    response.headers["Cache-Control"] = "no-store"
    return response


@operational_sessions_blueprint.errorhandler(ValidationError)
def invalid_operational_data(error: ValidationError) -> Response:
    return _error(error.id, 400)


@operational_sessions_blueprint.errorhandler(NotFoundError)
def operational_record_missing(error: NotFoundError) -> Response:
    return _error(error.id, 404)


@operational_sessions_blueprint.errorhandler(ConflictError)
def operational_record_conflict(error: ConflictError) -> Response:
    return _error(error.id, 409)


@operational_sessions_blueprint.errorhandler(ConfigurationError)
@operational_sessions_blueprint.errorhandler(PersistenceError)
def operational_database_unavailable(
    error: ConfigurationError | PersistenceError,
) -> Response:
    current_app.logger.error(
        "SQLite operational records unavailable: código %s", error.id
    )
    return _error("database unavailable", 503)


@operational_sessions_blueprint.errorhandler(Exception)
def unexpected_operational_error(error: Exception) -> Response:
    if isinstance(error, HTTPException) and error.code is not None and error.code < 500:
        return _error("invalid_request", error.code)
    current_app.logger.error("SQLite operational records error: código internal_error")
    return _error("internal_error", 500)


def _read_body(fields: frozenset[str]) -> dict[str, object] | None:
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or body.keys() - fields:
        return None
    return body


# Keep the Swagger 2.0 document and UI already used by the health endpoint.
def _object_schema(required: list[str], **properties: dict) -> dict:
    return {
        "type": "object",
        "required": required,
        "additionalProperties": False,
        "properties": properties,
    }


UUID_SCHEMA = {"type": "string", "format": "uuid"}
INSTANT_SCHEMA = {
    "type": "string",
    "format": "date-time",
    "description": "Supply a time zone. Responses use UTC with milliseconds.",
}
NON_NEGATIVE_INTEGER = {"type": "integer", "format": "int64", "minimum": 0}
STORED_TEXT = {"type": "string"}
STORED_INSTANT = {
    **STORED_TEXT,
    "description": "Timestamp as stored, including historical values.",
}
SQLITE_INTEGER = {
    "type": "integer",
    "format": "int64",
    "minimum": -(2**63),
    "maximum": 2**63 - 1,
}
SESSION_PROPERTIES = {
    "course_id": UUID_SCHEMA,
    "professor_id": UUID_SCHEMA,
    "start_at": {**INSTANT_SCHEMA, "example": "2026-09-01T08:00:00Z"},
    "end_at": {**INSTANT_SCHEMA, "example": "2026-09-01T10:00:00Z"},
    "status": {"type": "string", "enum": ["open", "closing", "closed"]},
    "closed_at": {
        **INSTANT_SCHEMA,
        "x-nullable": True,
        "description": "A date-time with a time zone for closed sessions, null otherwise.",
    },
    "late_after_minutes": {**NON_NEGATIVE_INTEGER, "example": 10},
    "expected_count": {**NON_NEGATIVE_INTEGER, "x-nullable": True},
}
SESSION_REQUIRED = [
    "course_id",
    "professor_id",
    "start_at",
    "end_at",
    "status",
    "late_after_minutes",
]
CHECK_IN_METHODS = ["button", "qr"]
ATTENDANCE_PROPERTIES = {
    "status": {
        "type": "string",
        "enum": ["present", "present_late", "absent", "notified_absence"],
    },
    "check_in_method": {"type": "string", "enum": CHECK_IN_METHODS, "x-nullable": True},
    "checked_in_at": {**INSTANT_SCHEMA, "x-nullable": True},
}
OPERATIONAL_OPENAPI = {
    "securityDefinitions": {
        "ServiceBearer": {
            "type": "apiKey",
            "name": "Authorization",
            "in": "header",
            "description": (
                "Enter Bearer followed by a space and the internal service token. "
                "Keep the token on the calling server. The calling application "
                "authorizes every user's operation and resource, including global lists."
            ),
        },
    },
    "definitions": {
        "SessionWrite": {
            **_object_schema(SESSION_REQUIRED, **SESSION_PROPERTIES),
            "example": {
                "course_id": "00000000-0000-4000-8000-0000000000a1",
                "professor_id": "00000000-0000-4000-8000-0000000000b1",
                "start_at": "2026-09-01T08:00:00Z",
                "end_at": "2026-09-01T10:00:00Z",
                "status": "open",
                "closed_at": None,
                "late_after_minutes": 10,
            },
        },
        "Session": _object_schema(
            ["id", *SESSION_PROPERTIES],
            id=STORED_TEXT,
            course_id=STORED_TEXT,
            professor_id=STORED_TEXT,
            start_at={**STORED_INSTANT, "minLength": 1},
            end_at={**STORED_INSTANT, "minLength": 1},
            status=SESSION_PROPERTIES["status"],
            closed_at={**STORED_INSTANT, "x-nullable": True},
            late_after_minutes=SQLITE_INTEGER,
            expected_count={**SQLITE_INTEGER, "x-nullable": True},
        ),
        "AttendanceCreate": {
            **_object_schema(
                ["student_id", "status"], student_id=UUID_SCHEMA, **ATTENDANCE_PROPERTIES
            ),
            "example": {
                "student_id": "00000000-0000-4000-8000-0000000000c1",
                "status": "present",
                "check_in_method": "qr",
                "checked_in_at": "2026-09-01T08:05:00Z",
            },
        },
        "AttendanceUpdate": {
            **_object_schema(["status"], **ATTENDANCE_PROPERTIES),
            "example": {
                "status": "present_late",
                "check_in_method": "button",
                "checked_in_at": "2026-09-01T08:25:00Z",
            },
        },
        "Attendance": _object_schema(
            ["session_id", "student_id", *ATTENDANCE_PROPERTIES],
            session_id=STORED_TEXT,
            student_id=STORED_TEXT,
            status=ATTENDANCE_PROPERTIES["status"],
            check_in_method={
                "type": "string",
                "enum": [*CHECK_IN_METHODS, None],
                "x-nullable": True,
            },
            checked_in_at={**STORED_INSTANT, "x-nullable": True},
        ),
    },
}


def _schema_ref(name: str) -> dict:
    return {"$ref": f"#/definitions/{name}"}


def _path_uuid(name: str) -> dict:
    return {"name": name, "in": "path", "required": True, **UUID_SCHEMA}


def _json_body(schema: str) -> dict:
    return {"name": "body", "in": "body", "required": True, "schema": _schema_ref(schema)}


SESSION_ID = _path_uuid("session_id")
STUDENT_ID = _path_uuid("student_id")
SESSION_SCHEMA = _schema_ref("Session")
ATTENDANCE_SCHEMA = _schema_ref("Attendance")
ATTENDANCE_LIST_SCHEMA = {"type": "array", "items": ATTENDANCE_SCHEMA}
SESSION_RESPONSE = _object_schema(["session"], session=SESSION_SCHEMA)
ATTENDANCE_RESPONSE = _object_schema(["attendance"], attendance=ATTENDANCE_SCHEMA)
ATTENDANCE_LIST_RESPONSE = _object_schema(["attendances"], attendances=ATTENDANCE_LIST_SCHEMA)
ATTENDANCE_WRITE_RULES = (
    "Present and present_late require a check-in method and a time within the session. "
    "Absent and notified_absence require null check-in fields."
)
ERROR_RESPONSES = {
    400: "Invalid request shape (`invalid_request`) or a validation error from SQLite data access.",
    401: "The service Bearer token is missing or invalid (`unauthorized`).",
    404: "The resource is missing (`session.missing` or `attendance.missing`).",
    409: "The write conflicts with the stored data, such as a duplicate mark (`attendance.taken`).",
    500: "An unexpected service error occurred (`internal_error`).",
    503: "The service token is unavailable (`service_unavailable`) or SQLite is unavailable.",
}


def _document_operation(
    summary: str,
    tag: str,
    schema: dict,
    *,
    parameters: tuple[dict, ...] = (),
    description: str = "",
    created: bool = False,
    location: bool = False,
    errors: tuple[int, ...] = (),
) -> dict:
    responses = {
        status: {
            "description": ERROR_RESPONSES[status],
            "schema": _object_schema(["error"], error={"type": "string"}),
        }
        for status in (400, 401, *errors, 500, 503)
    }
    responses[401]["headers"] = {
        "WWW-Authenticate": {"type": "string", "description": "Bearer challenge."}
    }
    success_status = 201 if created else 200
    responses[success_status] = {
        "description": "Created." if created else "Successful request.",
        "schema": schema,
        "headers": {
            "Cache-Control": {"type": "string", "description": "Always no-store."},
        },
    }
    if location:
        responses[success_status]["headers"]["Location"] = {
            "type": "string", "description": "Relative URL of the created session."
        }
    return {
        "summary": summary,
        "description": description,
        "tags": [tag],
        "security": [{"ServiceBearer": []}],
        "consumes": ["application/json"],
        "produces": ["application/json"],
        "parameters": list(parameters),
        "responses": responses,
    }


@operational_sessions_blueprint.post("/sessions")
@swag_from(_document_operation(
    "Create a session",
    "sessions",
    SESSION_RESPONSE,
    parameters=(_json_body("SessionWrite"),),
    description="The end time must follow the start time. The service generates the UUID.",
    created=True,
    location=True,
    errors=(409,),
))
def create_session() -> Response:
    body = _read_body(SESSION_FIELDS)
    if body is None:
        return _error("invalid_request", 400)
    session = add_session({"session": validate_model(SessionCreate, body)})["session"]
    response = jsonify({"session": session.model_dump()})
    response.status_code = 201
    response.headers["Location"] = url_for(".get_session", session_id=session.id)
    return response


@operational_sessions_blueprint.get("/sessions")
@swag_from(_document_operation(
    "List sessions",
    "sessions",
    _object_schema(["sessions"], sessions={"type": "array", "items": SESSION_SCHEMA}),
    parameters=(
        {"name": "course_id", "in": "query", **UUID_SCHEMA},
        {"name": "professor_id", "in": "query", **UUID_SCHEMA},
    ),
    description="Use at most one filter. Repeated and combined filters are invalid.",
))
def list_sessions() -> Response:
    course_ids = request.args.getlist("course_id")
    professor_ids = request.args.getlist("professor_id")
    if request.args.keys() - {"course_id", "professor_id"} or (
        len(course_ids) + len(professor_ids) > 1
    ):
        return _error("invalid_request", 400)
    if course_ids:
        result = retrieve_all_sessions_by_course({"course_id": course_ids[0]})
    elif professor_ids:
        result = retrieve_all_sessions_by_professor({"professor_id": professor_ids[0]})
    else:
        result = retrieve_all_sessions()
    return jsonify({"sessions": [session.model_dump() for session in result["sessions"]]})


@operational_sessions_blueprint.get("/sessions/<session_id>")
@swag_from(_document_operation(
    "Read a session and its attendance",
    "sessions",
    _object_schema(
        ["session", "attendances"],
        session=SESSION_SCHEMA,
        attendances=ATTENDANCE_LIST_SCHEMA,
    ),
    parameters=(SESSION_ID,),
    description="Read the session and its marks from the same SQLite snapshot.",
    errors=(404,),
))
def get_session(session_id: str) -> Response:
    result = retrieve_session_with_attendances({"id": session_id})
    session = result["session"]
    if session is None:
        return _error("session.missing", 404)
    return jsonify({
        "session": session.model_dump(),
        "attendances": [mark.model_dump() for mark in result["attendances"]],
    })


@operational_sessions_blueprint.put("/sessions/<session_id>")
@swag_from(_document_operation(
    "Replace a session",
    "sessions",
    SESSION_RESPONSE,
    parameters=(SESSION_ID, _json_body("SessionWrite")),
    description="Replace its editable fields and keep all existing marks within the window.",
    errors=(404, 409),
))
def replace_session(session_id: str) -> Response:
    body = _read_body(SESSION_FIELDS)
    if body is None:
        return _error("invalid_request", 400)
    session = validate_model(Session, {**body, "id": session_id})
    updated = update_session({"session": session})["session"]
    if updated is None:
        return _error("session.missing", 404)
    return jsonify({"session": updated.model_dump()})


@operational_sessions_blueprint.get("/sessions/<session_id>/attendances")
@swag_from(_document_operation(
    "List attendance for a session",
    "attendances",
    ATTENDANCE_LIST_RESPONSE,
    parameters=(SESSION_ID,),
    description="An existing session can have an empty list.",
    errors=(404,),
))
def list_session_attendances(session_id: str) -> Response:
    result = retrieve_session_with_attendances({"id": session_id})
    if result["session"] is None:
        return _error("session.missing", 404)
    return jsonify({"attendances": [mark.model_dump() for mark in result["attendances"]]})


@operational_sessions_blueprint.get("/attendances")
@swag_from(_document_operation(
    "List all attendance",
    "attendances",
    ATTENDANCE_LIST_RESPONSE,
    description="The calling application must authorize access to the full list.",
))
def list_attendances() -> Response:
    result = retrieve_all_attendances()
    return jsonify({"attendances": [mark.model_dump() for mark in result["attendances"]]})


@operational_sessions_blueprint.post("/sessions/<session_id>/attendances")
@swag_from(_document_operation(
    "Record attendance",
    "attendances",
    ATTENDANCE_RESPONSE,
    parameters=(SESSION_ID, _json_body("AttendanceCreate")),
    description=ATTENDANCE_WRITE_RULES,
    created=True,
    errors=(404, 409),
))
def record_attendance(session_id: str) -> Response:
    body = _read_body(ATTENDANCE_CREATE_FIELDS)
    if body is None:
        return _error("invalid_request", 400)
    attendance = validate_model(Attendance, {**body, "session_id": session_id})
    recorded = add_attendance({"attendance": attendance})["attendance"]
    response = jsonify({"attendance": recorded.model_dump()})
    response.status_code = 201
    return response


@operational_sessions_blueprint.put("/sessions/<session_id>/attendances/<student_id>")
@swag_from(_document_operation(
    "Correct attendance",
    "attendances",
    ATTENDANCE_RESPONSE,
    parameters=(SESSION_ID, STUDENT_ID, _json_body("AttendanceUpdate")),
    description=ATTENDANCE_WRITE_RULES,
    errors=(404, 409),
))
def correct_attendance(session_id: str, student_id: str) -> Response:
    body = _read_body(ATTENDANCE_UPDATE_FIELDS)
    if body is None:
        return _error("invalid_request", 400)
    attendance = validate_model(
        Attendance,
        {**body, "session_id": session_id, "student_id": student_id},
    )
    updated = update_attendance({"attendance": attendance})["attendance"]
    if updated is None:
        return _error("attendance.missing", 404)
    return jsonify({"attendance": updated.model_dump()})
