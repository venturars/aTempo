"""Operational HTTP contracts against an isolated SQLite file."""

import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing, contextmanager
from datetime import datetime
from http.client import HTTPConnection
from pathlib import Path
from time import monotonic, sleep
from unittest.mock import patch
from uuid import UUID, uuid4

from data_access_sqlite import reset_pool
from data_access_sqlite.sqlite.bootstrap import bootstrap_operational_schema
from jsonschema import Draft4Validator, FormatChecker

from api_sqlite.app import create_app

SCHEMA_PATH = Path(__file__).resolve().parents[2] / "sqlite" / "schema.sql"
COURSE_ID = "00000000-0000-4000-8000-0000000000a1"
PROFESSOR_ID = "00000000-0000-4000-8000-0000000000b1"
STUDENT_ID = "00000000-0000-4000-8000-0000000000c1"
SESSION_WRITE = {
    "course_id": COURSE_ID.upper(),
    "professor_id": PROFESSOR_ID.upper(),
    "start_at": "2026-09-01T10:00:00+02:00",
    "end_at": "2026-09-01T10:00:00Z",
    "status": "open",
    "late_after_minutes": 10,
}
ATTENDANCE_WRITE = {
    "student_id": STUDENT_ID.upper(),
    "status": "present",
    "check_in_method": "qr",
    "checked_in_at": "2026-09-01T10:05:00+02:00",
}
ATTENDANCE_CORRECTION = {
    "status": "present_late",
    "check_in_method": "button",
    "checked_in_at": "2026-09-01T10:25:00+02:00",
}

SWAGGER_FORMATS = FormatChecker()


@SWAGGER_FORMATS.checks("date-time", raises=ValueError)
def has_valid_zoned_date_time(value):
    # jsonschema's built-in date-time checker requires an optional dependency.
    return not isinstance(value, str) or datetime.fromisoformat(value).tzinfo is not None


def json_schema_with_nullable_fields(value):
    """Translate Swagger 2.0's x-nullable extension for JSON Schema validation."""
    if isinstance(value, list):
        return [json_schema_with_nullable_fields(item) for item in value]
    if not isinstance(value, dict):
        return value
    schema = {
        key: json_schema_with_nullable_fields(item)
        for key, item in value.items()
        if key != "x-nullable"
    }
    if value.get("x-nullable") is True:
        return {"anyOf": [schema, {"type": "null"}]}
    return schema

FLASK_SERVER = """
import sys
from pathlib import Path

from werkzeug.serving import make_server

from api_sqlite.app import create_app

with make_server("127.0.0.1", 0, create_app()) as server:
    Path(sys.argv[1]).write_text(str(server.port), encoding="ascii")
    server.serve_forever()
"""


class OperationalSessionTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.database_path = self.directory / "operational.sqlite"
        self.token = uuid4().hex
        self.headers = {"Authorization": f"Bearer {self.token}"}
        environment = patch.dict(os.environ, {
            "ATEMPO_SQLITE_SERVICE_TOKEN": self.token,
            "SQLITE_DATABASE_URL": f"sqlite:///{self.database_path}",
        })
        environment.start()
        self.addCleanup(environment.stop)
        reset_pool()
        self.addCleanup(reset_pool)
        bootstrap_operational_schema(SCHEMA_PATH)
        self.app = create_app({"TESTING": True})
        self.client = self.app.test_client()

    def request(self, method, path, status, **kwargs):
        response = self.client.open(path, method=method, headers=self.headers, **kwargs)
        self.assertEqual(response.status_code, status)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertTrue(response.is_json)
        return response.get_json()

    def create_session(self, **fields):
        body = self.request("POST", "/sessions", 201, json={**SESSION_WRITE, **fields})
        return body["session"]

    def record_attendance(self, session_id):
        body = self.request(
            "POST", f"/sessions/{session_id}/attendances", 201, json=ATTENDANCE_WRITE,
        )
        return body["attendance"]

    def assert_persisted_date_error(self, method, path, body, code, stored_date):
        with self.assertLogs(self.app.logger, level="ERROR") as errors:
            response = self.request(method, path, 503, json=body)
        self.assertEqual(response, {"error": "database unavailable"})
        record, = errors.records
        self.assertIsNone(record.exc_info)
        self.assertIsNone(record.stack_info)
        message = record.getMessage()
        self.assertIn(f"código {code}", message)
        self.assertEqual(len(message.splitlines()), 1)
        for value in (
            stored_date, self.token, os.environ["SQLITE_DATABASE_URL"], "Traceback",
            "attendance.checked_in_at", "session.start_at", "session.end_at",
        ):
            self.assertNotIn(value, message)

    @contextmanager
    def flask_process(self, name):
        port_path = self.directory / f"{name}.port"
        log_path = self.directory / f"{name}.log"
        with log_path.open("w", encoding="utf-8") as log:
            process = subprocess.Popen(
                [sys.executable, "-c", FLASK_SERVER, str(port_path)],
                stdout=log,
                stderr=subprocess.STDOUT,
            )
            try:
                deadline = monotonic() + 10
                while monotonic() < deadline and process.poll() is None:
                    if port_path.is_file():
                        port = port_path.read_text(encoding="ascii")
                        if port:
                            break
                    sleep(0.05)
                else:
                    self.fail(f"Flask process {name} did not start: {log_path.read_text()}")
                yield int(port), log_path
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=5)

    def request_process(self, port, method, path, status, body=None):
        headers = self.headers.copy()
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body)
        with closing(HTTPConnection("127.0.0.1", port, timeout=5)) as connection:
            connection.request(method, path, body=body, headers=headers)
            with connection.getresponse() as response:
                self.assertEqual(response.status, status)
                self.assertEqual(response.getheader("Cache-Control"), "no-store")
                return json.load(response), response.getheader("Location")

    def test_session_and_attendance_persist_after_restart(self) -> None:
        reset_pool()
        with self.flask_process("first") as (port, log_path):
            created, location = self.request_process(port, "POST", "/sessions", 201, SESSION_WRITE)
            session = created["session"]
            session_id = session["id"]
            self.assertEqual(session_id, str(UUID(session_id)))
            self.assertEqual(location, f"/sessions/{session_id}")
            self.assertEqual(created, {"session": {
                **SESSION_WRITE,
                "id": session_id,
                "course_id": COURSE_ID,
                "professor_id": PROFESSOR_ID,
                "start_at": "2026-09-01T08:00:00.000Z",
                "end_at": "2026-09-01T10:00:00.000Z",
                "closed_at": None,
                "expected_count": None,
            }})
            marks_path = f"{location}/attendances"
            recorded, _ = self.request_process(port, "POST", marks_path, 201, ATTENDANCE_WRITE)
            mark = {
                **ATTENDANCE_WRITE,
                "session_id": session_id,
                "student_id": STUDENT_ID,
                "checked_in_at": "2026-09-01T08:05:00.000Z",
            }
            self.assertEqual(recorded, {"attendance": mark})
            snapshot, _ = self.request_process(port, "GET", location, 200)
            self.assertEqual(snapshot, {"session": session, "attendances": [mark]})
            self.request_process(port, "GET", f"/sessions?course_id={COURSE_ID}", 200)
            corrected, _ = self.request_process(
                port, "PUT", f"{marks_path}/{STUDENT_ID}", 200, ATTENDANCE_CORRECTION,
            )
            self.assertEqual(corrected, {"attendance": {
                **mark, **ATTENDANCE_CORRECTION, "checked_in_at": "2026-09-01T08:25:00.000Z",
            }})
            snapshot, _ = self.request_process(port, "GET", location, 200)
            self.assertEqual(snapshot, {"session": session, "attendances": [corrected["attendance"]]})

        access_log = log_path.read_text(encoding="utf-8")
        self.assertIn("/sessions", access_log)
        for value in (self.token, session_id, STUDENT_ID, COURSE_ID, PROFESSOR_ID):
            self.assertNotIn(value, access_log)

        with self.flask_process("restarted") as (port, _):
            persisted, _ = self.request_process(port, "GET", location, 200)
            self.assertEqual(persisted, snapshot)

    def test_replace_attendance(self) -> None:
        session_id = self.create_session()["id"]
        self.record_attendance(session_id)
        path = f"/sessions/{session_id}/attendances"
        corrected = self.request(
            "PUT", f"{path}/{STUDENT_ID.upper()}", 200, json=ATTENDANCE_CORRECTION,
        )
        mark = {
            **ATTENDANCE_CORRECTION,
            "session_id": session_id,
            "student_id": STUDENT_ID,
            "checked_in_at": "2026-09-01T08:25:00.000Z",
        }
        self.assertEqual(corrected, {"attendance": mark})
        self.assertEqual(self.request("GET", path, 200), {"attendances": [mark]})
        self.assertEqual(self.request("GET", "/attendances", 200), {"attendances": [mark]})

    def test_invalid_attendance_preserves_row(self) -> None:
        session_id = self.create_session()["id"]
        original = self.record_attendance(session_id)
        path = f"/sessions/{session_id}/attendances"
        invalid_marks = (
            ({"status": "invalid"}, "attendance.status.format"),
            ({"check_in_method": None}, "attendance.check_in_method.required"),
            ({"checked_in_at": None}, "attendance.checked_in_at.required"),
            ({"status": "absent"}, "attendance.check_in_method.forbidden"),
            ({"status": "absent", "check_in_method": None}, "attendance.checked_in_at.forbidden"),
            ({"checked_in_at": "2026-09-31T08:25:00Z"}, "attendance.checked_in_at.date"),
            ({"checked_in_at": "2026-09-01T11:00:01Z"}, "attendance.checked_in_at.window"),
        )
        for fields, error in invalid_marks:
            with self.subTest(error=error):
                result = self.request(
                    "PUT", f"{path}/{STUDENT_ID}", 400, json={**ATTENDANCE_CORRECTION, **fields},
                )
                self.assertEqual(result, {"error": error})
                self.assertEqual(self.request("GET", path, 200), {"attendances": [original]})

    def test_replace_session_with_an_impossible_stored_check_in_date(self) -> None:
        session = self.create_session()
        original_mark = self.record_attendance(session["id"])
        stored_date = "2026-02-30T08:05:00.000Z"
        with closing(sqlite3.connect(self.database_path)) as database, database:
            database.execute(
                "UPDATE attendance SET checked_in_at = ? WHERE session_id = ? AND student_id = ?",
                (stored_date, session["id"], original_mark["student_id"]),
            )

        path = f"/sessions/{session['id']}"
        replacement = {**SESSION_WRITE, "status": "closing", "late_after_minutes": 15}
        self.assert_persisted_date_error(
            "PUT", path, replacement, "attendance.unreadable_row", stored_date,
        )
        self.assertEqual(self.request("GET", path, 200), {
            "session": session,
            "attendances": [{**original_mark, "checked_in_at": stored_date}],
        })

    def test_write_attendance_with_an_impossible_stored_session_date(self) -> None:
        for field, stored_date in (
            ("start_at", "2026-02-30T10:00:00.000Z"),
            ("end_at", "2026-11-31T10:00:00.000Z"),
        ):
            with self.subTest(field=field):
                session = self.create_session()
                original_mark = self.record_attendance(session["id"])
                stored_session = {**session, field: stored_date}
                with closing(sqlite3.connect(self.database_path)) as database, database:
                    database.execute(
                        "UPDATE session SET start_at = :start_at, end_at = :end_at WHERE id = :id",
                        stored_session,
                    )

                path = f"/sessions/{session['id']}"
                marks_path = f"{path}/attendances"
                for method, target, body in (
                    ("POST", marks_path, {**ATTENDANCE_WRITE, "student_id": str(uuid4())}),
                    ("PUT", f"{marks_path}/{STUDENT_ID}", ATTENDANCE_CORRECTION),
                ):
                    with self.subTest(method=method):
                        self.assert_persisted_date_error(
                            method, target, body, "session.unreadable_row", stored_date,
                        )
                        self.assertEqual(self.request("GET", path, 200), {
                            "session": stored_session,
                            "attendances": [original_mark],
                        })

    def test_duplicate_attendance_is_conflict(self) -> None:
        session_id = self.create_session()["id"]
        original = self.record_attendance(session_id)
        path = f"/sessions/{session_id}/attendances"
        duplicate = self.request(
            "POST", path, 409, json={**ATTENDANCE_WRITE, **ATTENDANCE_CORRECTION},
        )
        self.assertEqual(duplicate, {"error": "attendance.taken"})
        self.assertEqual(self.request("GET", path, 200), {"attendances": [original]})

    def test_missing_session_and_attendance(self) -> None:
        missing_path = f"/sessions/{uuid4()}"
        self.assertEqual(self.request("GET", missing_path, 404), {"error": "session.missing"})
        missing = self.request("POST", f"{missing_path}/attendances", 404, json=ATTENDANCE_WRITE)
        self.assertEqual(missing, {"error": "session.missing"})
        session = self.create_session()
        path = f"/sessions/{session['id']}"
        self.assertEqual(self.request("GET", path, 200), {"session": session, "attendances": []})
        self.assertEqual(self.request("GET", f"{path}/attendances", 200), {"attendances": []})
        missing = self.request(
            "PUT", f"{path}/attendances/{STUDENT_ID}", 404, json=ATTENDANCE_CORRECTION,
        )
        self.assertEqual(missing, {"error": "attendance.missing"})

    def test_session_filters_and_replacement(self) -> None:
        marked = self.create_session()
        same_course = self.create_session(professor_id=str(uuid4()))
        same_professor = self.create_session(course_id=str(uuid4()))
        mark = self.record_attendance(marked["id"])

        self.assertCountEqual(
            self.request("GET", "/sessions", 200)["sessions"],
            [marked, same_course, same_professor],
        )
        for field, value, matching in (
            ("course_id", COURSE_ID.upper(), same_course),
            ("professor_id", PROFESSOR_ID.upper(), same_professor),
        ):
            with self.subTest(field=field):
                filtered = self.request("GET", "/sessions", 200, query_string={field: value})
                self.assertCountEqual(filtered["sessions"], [marked, matching])

        path = f"/sessions/{marked['id']}"
        replacement = {**SESSION_WRITE, "status": "closing", "late_after_minutes": 15}
        updated = self.request("PUT", path, 200, json=replacement)
        self.assertEqual(updated, {"session": {**marked, "status": "closing", "late_after_minutes": 15}})
        invalid = self.request(
            "PUT", path, 400, json={**replacement, "end_at": "2026-09-01T08:01:00Z"},
        )
        self.assertEqual(invalid, {"error": "attendance.checked_in_at.window"})
        self.assertEqual(self.request("GET", path, 200), {**updated, "attendances": [mark]})

    def test_rejects_malformed_requests(self) -> None:
        for options, error in (
            ({"data": "{", "content_type": "application/json"}, "invalid_request"),
            ({"json": []}, "invalid_request"),
            ({"json": {**SESSION_WRITE, "id": STUDENT_ID}}, "invalid_request"),
            ({"json": {**SESSION_WRITE, "late_after_minutes": "10"}}, "session.late_after_minutes.integer"),
        ):
            with self.subTest(options=options):
                self.assertEqual(self.request("POST", "/sessions", 400, **options), {"error": error})

        for query, error in (
            ([("course_id", COURSE_ID), ("course_id", COURSE_ID)], "invalid_request"),
            ({"course_id": COURSE_ID, "professor_id": PROFESSOR_ID}, "invalid_request"),
            ({"student_id": STUDENT_ID}, "invalid_request"),
            ({"course_id": "invalid"}, "session.course_id.uuid"),
        ):
            with self.subTest(query=query):
                self.assertEqual(
                    self.request("GET", "/sessions", 400, query_string=query), {"error": error},
                )
        result = self.request("GET", "/sessions/invalid", 400)
        self.assertEqual(result, {"error": "session.id.uuid"})
        self.assertEqual(self.request("GET", "/sessions", 200), {"sessions": []})

    def test_historical_read_responses_match_the_published_schemas(self) -> None:
        session = self.create_session()
        legacy_session = {
            "id": "LEGACY-1",
            "course_id": "legacy-course",
            "professor_id": "legacy-professor",
            "start_at": "2026-02-30T10:00:00.000Z",
            "end_at": "2026-02-30T11:00:00.000Z",
            "status": "open",
            "closed_at": None,
            "late_after_minutes": -1,
            "expected_count": -2,
        }
        legacy_absence = {
            "session_id": session["id"],
            "student_id": "legacy-student",
            "status": "absent",
            "check_in_method": None,
            "checked_in_at": None,
        }
        legacy_check_in = {
            "session_id": session["id"],
            "student_id": "legacy-visitor",
            "status": "present",
            "check_in_method": "qr",
            "checked_in_at": legacy_session["start_at"],
        }
        with closing(sqlite3.connect(self.database_path)) as database, database:
            database.execute(
                """INSERT INTO session (id, course_id, professor_id, start_at, end_at,
                status, closed_at, late_after_minutes, expected_count)
                VALUES (:id, :course_id, :professor_id, :start_at, :end_at,
                :status, :closed_at, :late_after_minutes, :expected_count)""",
                legacy_session,
            )
            database.executemany(
                """INSERT INTO attendance (session_id, student_id, status,
                check_in_method, checked_in_at) VALUES (:session_id, :student_id,
                :status, :check_in_method, :checked_in_at)""",
                [legacy_absence, legacy_check_in],
            )

        docs = self.client.get("/docs-json")
        self.assertEqual(docs.status_code, 200)
        document = docs.get_json()
        detail_path = f"/sessions/{session['id']}"
        for template, path, expected in (
            ("/sessions", "/sessions", {"sessions": [session, legacy_session]}),
            ("/attendances", "/attendances", {"attendances": [legacy_absence, legacy_check_in]}),
            ("/sessions/{session_id}/attendances", f"{detail_path}/attendances",
             {"attendances": [legacy_absence, legacy_check_in]}),
            ("/sessions/{session_id}", detail_path,
             {"session": session, "attendances": [legacy_absence, legacy_check_in]}),
        ):
            with self.subTest(path=template):
                body = self.request("GET", path, 200)
                response_schema = document["paths"][template]["get"]["responses"]["200"]["schema"]
                schema = json_schema_with_nullable_fields({
                    **response_schema, "definitions": document["definitions"],
                })
                Draft4Validator(schema, format_checker=SWAGGER_FORMATS).validate(body)
                self.assertEqual(set(body), set(expected))
                for key, value in expected.items():
                    if isinstance(value, list):
                        self.assertCountEqual(body[key], value)
                    else:
                        self.assertEqual(body[key], value)

    def test_unreadable_stored_rows_return_a_generic_503_and_safe_log(self) -> None:
        session = self.create_session()
        bad_threshold = "unreadable-threshold-fixture"
        bad_student = b"unreadable-student-fixture"
        with closing(sqlite3.connect(self.database_path)) as database, database:
            database.execute(
                "UPDATE session SET late_after_minutes = ? WHERE id = ?",
                (bad_threshold, session["id"]),
            )
            database.execute(
                "INSERT INTO attendance VALUES (?, ?, 'absent', NULL, NULL)",
                (session["id"], bad_student),
            )

        for path, code in (
            ("/sessions", "session.unreadable_row"),
            ("/attendances", "attendance.unreadable_row"),
        ):
            with self.subTest(path=path):
                with self.assertLogs(self.app.logger, level="ERROR") as errors:
                    response = self.request("GET", path, 503)
                self.assertEqual(response, {"error": "database unavailable"})
                record, = errors.records
                self.assertIsNone(record.exc_info)
                self.assertIsNone(record.stack_info)
                message = record.getMessage()
                self.assertIn(f"código {code}", message)
                self.assertEqual(len(message.splitlines()), 1)
                for value in (
                    bad_threshold, bad_student.decode(), self.token, session["id"],
                    os.environ["SQLITE_DATABASE_URL"], "Traceback",
                    "session.late_after_minutes", "attendance.student_id",
                ):
                    self.assertNotIn(value, message)

        with self.assertNoLogs(self.app.logger, level="ERROR"):
            response = self.request("GET", "/sessions/invalid", 400)
        self.assertEqual(response, {"error": "session.id.uuid"})

    def test_authorization_and_database_failures(self) -> None:
        reset_pool()
        session_path = f"/sessions/{uuid4()}"
        marks_path = f"{session_path}/attendances"
        operations = (
            ("GET", "/sessions"), ("POST", "/sessions"),
            ("GET", session_path), ("PUT", session_path),
            ("GET", "/attendances"), ("GET", marks_path), ("POST", marks_path),
            ("PUT", f"{marks_path}/{STUDENT_ID}"),
        )
        with patch("data_access_sqlite.sqlite.pool.create_engine") as open_sqlite:
            for method, path in operations:
                for headers in ({}, {"Authorization": f"Bearer {uuid4().hex}"}):
                    with self.subTest(method=method, path=path, credential=bool(headers)):
                        result = self.client.open(path, method=method, headers=headers)
                        self.assertEqual(result.status_code, 401)
                        self.assertEqual(result.get_json(), {"error": "unauthorized"})
                        self.assertEqual(result.headers["WWW-Authenticate"], "Bearer")
                        self.assertEqual(result.headers["Cache-Control"], "no-store")
            with patch.dict(self.app.config, {"ATEMPO_SQLITE_SERVICE_TOKEN": None}):
                result = self.request("GET", "/sessions", 503)
                self.assertEqual(result, {"error": "service_unavailable"})
            open_sqlite.assert_not_called()

        unusable_url = f"sqlite:///{self.directory / 'missing' / 'database.sqlite'}"
        with patch.dict(os.environ, {"SQLITE_DATABASE_URL": unusable_url}):
            with self.assertLogs(self.app.logger, level="ERROR") as errors:
                result = self.request("PUT", f"{marks_path}/{STUDENT_ID}", 503, json=ATTENDANCE_CORRECTION)
        self.assertEqual(result, {"error": "database unavailable"})
        self.assertEqual(len(errors.records), 1)
        self.assertIn("sqlite.unmapped", errors.output[0])
        for value in (self.token, unusable_url, STUDENT_ID, "present_late", "Traceback"):
            self.assertNotIn(value, errors.output[0])
        self.assertIsNone(errors.records[0].exc_info)

    def test_openapi_includes_operational_contract(self) -> None:
        response = self.client.get("/docs-json")
        self.assertEqual(response.status_code, 200)
        document = response.get_json()
        security = document["securityDefinitions"]
        paths = document["paths"]
        operations = {
            "/sessions": {"get": {"200"}, "post": {"201"}},
            "/sessions/{session_id}": {"get": {"200", "404"}, "put": {"200", "404"}},
            "/sessions/{session_id}/attendances": {"get": {"200", "404"}, "post": {"201", "404", "409"}},
            "/sessions/{session_id}/attendances/{student_id}": {"put": {"200", "404"}},
            "/attendances": {"get": {"200"}},
        }
        for path, methods in operations.items():
            self.assertEqual(set(paths[path]), set(methods))
            for method, statuses in methods.items():
                with self.subTest(path=path, method=method):
                    operation = paths[path][method]
                    self.assertLessEqual(statuses | {"400", "401", "503"}, set(operation["responses"]))
                    scheme = next(iter(operation["security"][0]))
                    self.assertEqual(security[scheme]["name"], "Authorization")
                    self.assertEqual(security[scheme]["in"], "header")
                    self.assertIn("Bearer", security[scheme]["description"])
                    path_parameters = {
                        parameter["name"]: parameter["format"]
                        for parameter in operation.get("parameters", []) if parameter["in"] == "path"
                    }
                    self.assertEqual(path_parameters, {
                        field: "uuid" for field in ("session_id", "student_id") if f"{{{field}}}" in path
                    })

        filters = paths["/sessions"]["get"]["parameters"]
        self.assertEqual({(item["in"], item["name"], item["format"]) for item in filters}, {
            ("query", "course_id", "uuid"), ("query", "professor_id", "uuid"),
        })
        for path, method, fields, time_field in (
            ("/sessions", "post", set(SESSION_WRITE) | {"closed_at", "expected_count"}, "start_at"),
            ("/sessions/{session_id}", "put", set(SESSION_WRITE) | {"closed_at", "expected_count"}, "start_at"),
            ("/sessions/{session_id}/attendances", "post", set(ATTENDANCE_WRITE), "checked_in_at"),
            ("/sessions/{session_id}/attendances/{student_id}", "put", set(ATTENDANCE_CORRECTION), "checked_in_at"),
        ):
            with self.subTest(body=path, method=method):
                body, = [item for item in paths[path][method]["parameters"] if item["in"] == "body"]
                self.assertTrue(body["required"])
                schema = document["definitions"][body["schema"]["$ref"].split("/")[-1]]
                properties = schema["properties"]
                self.assertEqual(set(properties), fields)
                self.assertEqual(properties[time_field]["format"], "date-time")
                for field in fields & {"course_id", "professor_id", "student_id"}:
                    self.assertEqual(properties[field]["format"], "uuid")
                for field in fields & {"end_at", "closed_at"}:
                    self.assertEqual(properties[field]["format"], "date-time")
                for field in fields & {"late_after_minutes", "expected_count"}:
                    self.assertEqual(properties[field]["type"], "integer")
                    self.assertEqual(properties[field]["minimum"], 0)
                if "check_in_method" in fields:
                    self.assertCountEqual(properties["check_in_method"]["enum"], ["button", "qr"])

        self.assertIn("/health", paths)
        docs = self.client.get("/docs", follow_redirects=True)
        self.assertEqual(docs.status_code, 200)
        self.assertIn(b"/docs-json", docs.data)
        health = self.client.get("/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.get_json(), {"status": "ok"})


if __name__ == "__main__":
    unittest.main()
