"""HTTP contract tests with a temporary SQLite database on disk."""

import os
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from unittest.mock import patch

from data_access_sqlite import reset_pool

from api_sqlite.app import create_app

SESSION_ID = "session-2026-12-11"
SESSION_PATH = f"/teacher-sessions/{SESSION_ID}"
OPEN_SESSION_PATH = "/teacher-sessions/open"
STUDENT_ATTENDANCES_PATH = "/teacher-sessions/attendances/by-student"
SERVICE_TOKEN = "test-service-token"


def authorized_client(app):
    client = app.test_client()
    client.environ_base["HTTP_AUTHORIZATION"] = f"Bearer {SERVICE_TOKEN}"
    return client


def session_write(session_id: str = SESSION_ID) -> dict:
    return {
        "revision": None,
        "session": {
            "id": session_id,
            "courseId": "course-demo",
            "courseName": "Curso de prueba",
            "startsAt": "2026-12-11T09:00:00+02:00",
            "endsAt": "2026-12-11T10:00:00+02:00",
            "room": "Aula de prueba",
            "state": "open",
            "lateMinutes": 10,
        },
        "openedAt": 1796972400000,
        "records": [
            {
                "studentId": "alumna-demo",
                "name": "Alumna de prueba",
                "status": "present",
                "checkedInAt": "2026-12-11T09:02:00+02:00",
                "updatedBy": None,
                "updatedAt": None,
                "reason": None,
            },
            {
                "studentId": "alumno-demo",
                "name": "Alumno de prueba",
                "status": "late",
                "checkedInAt": None,
                "updatedBy": "profesor-demo",
                "updatedAt": "2026-12-11T07:25:00.000Z",
                "reason": "Ajuste de prueba",
            },
        ],
    }


class TeacherSessionEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.database_path = Path(temporary_directory.name) / "teacher.sqlite"
        self.database_url = f"sqlite:///{self.database_path}"
        environment = patch.dict(os.environ, {"SQLITE_DATABASE_URL": self.database_url})
        environment.start()
        self.addCleanup(environment.stop)
        reset_pool()
        self.addCleanup(reset_pool)
        self.app = create_app({"TESTING": True, "ATEMPO_SQLITE_SERVICE_TOKEN": SERVICE_TOKEN})
        self.client = authorized_client(self.app)

    def test_missing_service_token_refuses_all_teacher_session_operations(self) -> None:
        self.app.config["ATEMPO_SQLITE_SERVICE_TOKEN"] = None
        for method, path in [
            ("get", SESSION_PATH),
            ("put", SESSION_PATH),
            ("post", SESSION_PATH + "/cancel-opening"),
            ("get", OPEN_SESSION_PATH),
            ("get", "/teacher-sessions/states"),
            ("get", STUDENT_ATTENDANCES_PATH),
            ("post", "/teacher-sessions/check-in-receipts/lookup"),
        ]:
            with self.subTest(method=method, path=path):
                response = getattr(self.client, method)(path)
                self.assertEqual(response.status_code, 503)
                self.assertEqual(response.get_json(), {"error": "service_unavailable"})

    def test_conditional_save_rejects_an_opening_after_states_were_read(self) -> None:
        first = session_write()
        self.assertEqual(self.client.put(SESSION_PATH, json=first).status_code, 200)
        expected_states = self.client.get("/teacher-sessions/states").get_json()
        second = session_write("session-concurrent")
        self.assertEqual(
            self.client.put("/teacher-sessions/session-concurrent", json=second).status_code, 200
        )
        update = {**first, "revision": 1, "records": [], "expectedStates": expected_states}
        self.assertEqual(self.client.put(SESSION_PATH, json=update).status_code, 409)
        self.assertEqual(self.client.get(SESSION_PATH).get_json(), {**first, "revision": 1})
        update["expectedStates"] = self.client.get("/teacher-sessions/states").get_json()
        saved = self.client.put(SESSION_PATH, json=update)
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.get_json(), {**first, "records": [], "revision": 2})

    def test_missing_session_and_empty_open_session(self) -> None:
        missing = self.client.get(SESSION_PATH)
        no_open = self.client.get(OPEN_SESSION_PATH)

        self.assertEqual(missing.status_code, 404)
        self.assertEqual(no_open.status_code, 200)
        self.assertIsNone(no_open.get_json())

    def test_cancelled_generation_rejects_late_opening_after_restart(self) -> None:
        path = SESSION_PATH + "/cancel-opening"
        self.assertEqual(self.client.post(path, json={"generation": 3}).get_json(), {"cancelled": True})
        self.assertEqual(self.client.post(path, json={"generation": 2}).get_json(), {"cancelled": True})
        reset_pool()
        self.assertEqual(self.client.put(SESSION_PATH, json={**session_write(), "generation": 3}).status_code, 409)
        self.assertEqual(self.client.put(SESSION_PATH, json=session_write()).status_code, 409)
        self.assertEqual(self.client.put(SESSION_PATH, json={**session_write(), "generation": 4}).status_code, 200)
        self.assertEqual(self.client.post(path, json={"generation": 4}).get_json(), {"cancelled": False})

    def test_cancel_and_first_write_cannot_both_succeed(self) -> None:
        barrier = Barrier(2)
        def cancel():
            client = authorized_client(self.app)
            barrier.wait()
            return client.post(SESSION_PATH + "/cancel-opening", json={"generation": 1}).get_json()["cancelled"]
        def opening():
            client = authorized_client(self.app)
            barrier.wait()
            return client.put(SESSION_PATH, json={**session_write(), "generation": 1}).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            cancelled = pool.submit(cancel)
            opened = pool.submit(opening)
            self.assertEqual((cancelled.result(), opened.result()) in [(True, 409), (False, 200)], True)

    def test_session_state_lookup_excludes_records_and_requires_the_configured_token(self) -> None:
        self.app.config["ATEMPO_SQLITE_SERVICE_TOKEN"] = "test-service-token"
        auth = {"Authorization": "Bearer test-service-token"}
        open_session = session_write()
        self.assertEqual(self.client.put(SESSION_PATH, json=open_session, headers=auth).status_code, 200)
        closed_id = "session-2026-12-10"
        closed_session = session_write(closed_id)
        closed_session["session"]["state"] = "closed"
        self.assertEqual(
            self.client.put(f"/teacher-sessions/{closed_id}", json=closed_session, headers=auth).status_code,
            200,
        )

        states_path = "/teacher-sessions/states"
        self.assertEqual(self.app.test_client().get(states_path).status_code, 401)
        self.assertEqual(
            self.client.get(f"{states_path}?state=open", headers=auth).get_json(),
            [{"sessionId": SESSION_ID, "state": "open", "openedAt": open_session["openedAt"]}],
        )
        self.assertEqual(len(self.client.get(states_path, headers=auth).get_json()), 2)

    def test_snapshot_survives_recreating_the_app_and_database_pool(self) -> None:
        body = session_write()
        created = self.client.put(SESSION_PATH, json=body)
        self.assertEqual(created.status_code, 200)
        snapshot = {**body, "revision": 1}
        self.assertEqual(created.get_json(), snapshot)

        reset_pool()
        restarted_client = authorized_client(create_app({"TESTING": True, "ATEMPO_SQLITE_SERVICE_TOKEN": SERVICE_TOKEN}))

        by_id = restarted_client.get(SESSION_PATH)
        first_open = restarted_client.get(OPEN_SESSION_PATH)
        self.assertEqual(by_id.status_code, 200)
        self.assertEqual(by_id.get_json(), snapshot)
        self.assertEqual(first_open.get_json(), snapshot)

    def test_closed_timestamp_is_retained_and_listed_after_restart(self) -> None:
        closed = session_write()
        closed["session"]["state"] = "closed"
        closed["closedAt"] = 1796972435000
        self.assertEqual(self.client.put(SESSION_PATH, json=closed).status_code, 200)
        reset_pool()
        states = self.client.get("/teacher-sessions/states").get_json()
        self.assertEqual(states[0]["closedAt"], closed["closedAt"])

    def test_student_attendances_project_the_current_marks_for_each_session(self) -> None:
        first = session_write()
        second_id = "session-2026-12-11-evening"
        second = session_write(second_id)
        second["session"]["startsAt"] = "2026-12-11T19:00:00+02:00"
        second["records"][0].update(status="absent", checkedInAt=None)
        for body in [first, second]:
            path = f'/teacher-sessions/{body["session"]["id"]}'
            self.assertEqual(self.client.put(path, json=body).status_code, 200)

        reset_pool()
        client = authorized_client(create_app({"TESTING": True, "ATEMPO_SQLITE_SERVICE_TOKEN": SERVICE_TOKEN}))

        def history(student_id: str) -> dict:
            response = client.get(
                STUDENT_ATTENDANCES_PATH, query_string={"studentId": student_id}
            )
            self.assertEqual(response.status_code, 200)
            rows = response.get_json()
            by_session = {row["sessionId"]: row for row in rows}
            self.assertEqual(len(rows), len(by_session))
            return by_session

        first_row = {
            "sessionId": SESSION_ID,
            "startsAt": first["session"]["startsAt"],
            "checkedInAt": first["records"][0]["checkedInAt"],
            "status": "present",
        }
        self.assertEqual(
            history("alumna-demo"),
            {
                SESSION_ID: first_row,
                second_id: {
                    "sessionId": second_id,
                    "startsAt": second["session"]["startsAt"],
                    "checkedInAt": None,
                    "status": "absent",
                },
            },
        )
        self.assertEqual(
            history("alumno-demo")[SESSION_ID],
            {**first_row, "checkedInAt": None, "status": "late"},
        )
        self.assertEqual(history("alumna"), {})

        first["records"][0]["status"] = "late"
        self.assertEqual(
            client.put(SESSION_PATH, json={**first, "revision": 1}).status_code, 200
        )
        self.assertEqual(history("alumna-demo")[SESSION_ID], {**first_row, "status": "late"})

    def test_student_attendances_require_one_non_blank_student_id(self) -> None:
        for query in [{}, {"studentId": ""}, {"studentId": " "}, {"studentId": ["a", "b"]}]:
            with self.subTest(query=query):
                response = self.client.get(STUDENT_ATTENDANCES_PATH, query_string=query)
                self.assertEqual(response.status_code, 400)
        self.assertFalse(self.database_path.exists())

    def test_receipt_is_atomic_private_and_survives_restart(self) -> None:
        lookup_path = "/teacher-sessions/check-in-receipts/lookup"
        body = session_write()
        arrival = body["records"][0]
        confirmed = {
            "status": arrival["status"],
            "checkedInAt": arrival["checkedInAt"],
            "updatedAt": arrival["checkedInAt"],
        }
        lookup = {"studentId": arrival["studentId"], "attemptId": "attempt-a"}
        receipt = {**confirmed, **lookup}
        stored_receipt = {
            **confirmed,
            "sessionId": body["session"]["id"],
            "startsAt": body["session"]["startsAt"],
        }

        # Una sesión guardada en el formato anterior carece de recibo.
        self.assertEqual(self.client.put(SESSION_PATH, json=body).status_code, 200)
        with sqlite3.connect(self.database_path) as db:
            tables_before = db.execute("SELECT name FROM sqlite_schema").fetchall()
            self.assertIsNone(self.client.post(lookup_path, json=lookup).get_json())
            self.assertEqual(db.execute("SELECT name FROM sqlite_schema").fetchall(), tables_before)

        stale = {**body, "revision": 0, "receipt": receipt}
        self.assertEqual(self.client.put(SESSION_PATH, json=stale).status_code, 409)
        self.assertIsNone(self.client.post(lookup_path, json=lookup).get_json())
        saved = self.client.put(SESSION_PATH, json={**stale, "revision": 1})
        self.assertEqual(saved.get_json(), {**body, "revision": 2})
        corrected = {**body, "revision": 2, "records": []}
        self.assertEqual(self.client.put(SESSION_PATH, json=corrected).status_code, 200)

        reset_pool()
        restarted = authorized_client(create_app({"TESTING": True, "ATEMPO_SQLITE_SERVICE_TOKEN": SERVICE_TOKEN}))
        self.assertEqual(
            restarted.post(lookup_path, json=lookup).get_json(), stored_receipt
        )
        for different in [{"attemptId": "another"}, {"studentId": "another"}, {"sessionId": "another"}]:
            with self.subTest(different=different):
                result = restarted.post(lookup_path, json={**lookup, **different})
                self.assertEqual(result.status_code, 200)
                self.assertIsNone(result.get_json())

        another = session_write("session-2026-12-12")
        another_path = "/teacher-sessions/session-2026-12-12"
        collision = restarted.put(another_path, json={**another, "receipt": receipt})
        self.assertEqual(collision.status_code, 409)
        self.assertEqual(restarted.get(another_path).status_code, 404)
        self.assertEqual(restarted.get(SESSION_PATH).get_json(), {**corrected, "revision": 3})
        self.assertEqual(
            restarted.post(lookup_path, json=lookup).get_json(), stored_receipt
        )

    def test_first_open_session_follows_insertion_order_until_closed(self) -> None:
        first_id = "session-2026-12-12"
        first_path = f"/teacher-sessions/{first_id}"
        first = session_write(first_id)
        second = session_write()

        self.assertEqual(self.client.put(first_path, json=first).status_code, 200)
        self.assertEqual(self.client.put(SESSION_PATH, json=second).status_code, 200)
        self.assertEqual(
            self.client.get(OPEN_SESSION_PATH).get_json(), {**first, "revision": 1}
        )

        closed = {
            **first,
            "revision": 1,
            "session": {**first["session"], "state": "closed"},
        }
        closed_response = self.client.put(first_path, json=closed)
        self.assertEqual(closed_response.status_code, 200)
        self.assertEqual(closed_response.get_json(), {**closed, "revision": 2})
        self.assertEqual(
            self.client.get(OPEN_SESSION_PATH).get_json(), {**second, "revision": 1}
        )
        self.assertEqual(
            self.client.get(first_path).get_json(), {**closed, "revision": 2}
        )

    def test_duplicate_insert_cannot_replace_the_stored_snapshot(self) -> None:
        original = session_write()
        self.assertEqual(self.client.put(SESSION_PATH, json=original).status_code, 200)

        duplicate = {**original, "records": []}
        rejected = self.client.put(SESSION_PATH, json=duplicate)
        self.assertEqual(rejected.status_code, 409)
        self.assertEqual(
            self.client.get(SESSION_PATH).get_json(), {**original, "revision": 1}
        )

    def test_competing_updates_preserve_the_snapshot_that_wins(self) -> None:
        original = session_write()
        self.assertEqual(self.client.put(SESSION_PATH, json=original).status_code, 200)
        updates = [
            {**original, "revision": 1, "records": [record]}
            for record in original["records"]
        ]
        ready = Barrier(len(updates), timeout=5)

        def put(update: dict) -> int:
            client = authorized_client(self.app)
            ready.wait()
            return client.put(SESSION_PATH, json=update).status_code

        with ThreadPoolExecutor(max_workers=len(updates)) as executor:
            statuses = list(executor.map(put, updates))

        self.assertCountEqual(statuses, [200, 409])
        snapshot = self.client.get(SESSION_PATH).get_json()
        self.assertEqual(snapshot, {**updates[statuses.index(200)], "revision": 2})

    def test_malformed_snapshot_and_mismatched_id_fail_before_opening_db(self) -> None:
        valid = session_write()
        invalid_writes = [
            {"data": "{", "content_type": "application/json"},
            {"json": {**valid, "revision": "1"}},
            {"json": {**valid, "openedAt": True}},
            {"json": {**valid, "records": [{"status": "present"}]}},
            {"json": session_write("session-2026-12-12")},
        ]
        for write in invalid_writes:
            with self.subTest(write=write):
                self.assertEqual(self.client.put(SESSION_PATH, **write).status_code, 400)
        self.assertFalse(self.database_path.exists())

    def test_failed_database_access_keeps_last_write_and_logs_only_error_code(
        self,
    ) -> None:
        original = session_write()
        self.assertEqual(self.client.put(SESSION_PATH, json=original).status_code, 200)
        update = {**original, "revision": 1, "records": []}
        unavailable_path = self.database_path.parent / "missing" / "teacher.sqlite"
        with patch.dict(
            os.environ, {"SQLITE_DATABASE_URL": f"sqlite:///{unavailable_path}"}
        ):
            reset_pool()
            with self.assertLogs(self.app.logger, level="ERROR") as logs:
                failed_read = self.client.get(SESSION_PATH)
                failed_write = self.client.put(SESSION_PATH, json=update)

        for response in [failed_read, failed_write]:
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.get_json(), {"error": "database unavailable"})
        self.assertEqual(len(logs.records), 2)
        for record in logs.records:
            self.assertIsNone(record.exc_info)
            message = record.getMessage()
            self.assertIn("sqlite.unmapped", message)
            self.assertNotIn(str(unavailable_path), message)
            self.assertNotIn(SESSION_ID, message)
            self.assertNotIn("Ajuste de prueba", message)
            self.assertNotIn("Alumna de prueba", message)

        reset_pool()
        self.assertEqual(
            self.client.get(SESSION_PATH).get_json(), {**original, "revision": 1}
        )
