"""HTTP contract tests for the student notice routes, on a temporary SQLite file."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from data_access_sqlite import reset_pool
from data_access_sqlite.shared.errors import build_error

from api_sqlite.app import create_app

SERVICE_TOKEN = "token-de-prueba-del-servicio"
COURSE_ID = "course-demo"
STUDENT_ID = "alumna-demo"
OTHER_STUDENT_ID = "alumno-demo"
NOTICE_ID = "5c0f0a2e-1b7a-4c3d-9e8f-0a1b2c3d4e5f"
OTHER_NOTICE_ID = "6d1e1b3f-2c8b-4d4e-8f9a-1b2c3d4e5f60"
NOTICES_PATH = "/student-notices"
LOOKUP_PATH = "/student-notices/lookup"
AUTHORIZED = {"Authorization": f"Bearer {SERVICE_TOKEN}"}
REASON = "Tren retrasado por una avería"


def late_write(**changes: object) -> dict[str, object]:
    return {
        "id": NOTICE_ID,
        "courseId": COURSE_ID,
        "studentId": STUDENT_ID,
        "kind": "late",
        "date": "2026-12-14",
        "arrivalTime": "09:30",
        "reason": REASON,
        "createdAt": "2026-12-13T08:00:00.000Z",
        **changes,
    }


class StudentNoticeEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.database_path = Path(temporary_directory.name) / "notices.sqlite"
        environment = patch.dict(
            os.environ, {"SQLITE_DATABASE_URL": f"sqlite:///{self.database_path}"}
        )
        environment.start()
        self.addCleanup(environment.stop)
        reset_pool()
        self.addCleanup(reset_pool)
        self.app = create_app({"TESTING": True, "ATEMPO_SQLITE_SERVICE_TOKEN": SERVICE_TOKEN})
        self.client = self.app.test_client()

    def test_routes_refuse_a_missing_or_wrong_token_without_touching_data(self) -> None:
        for headers in [{}, {"Authorization": "Bearer otro-token"}, {"Authorization": "Basic x"}]:
            with self.subTest(headers=headers):
                write = self.client.post(NOTICES_PATH, json=late_write(), headers=headers)
                read = self.client.get(f"{NOTICES_PATH}?courseId={COURSE_ID}", headers=headers)
                lookup = self.client.post(LOOKUP_PATH, json={"studentId": STUDENT_ID}, headers=headers)

                for response in (write, read, lookup):
                    self.assertEqual(response.status_code, 401)
                    self.assertEqual(response.headers["WWW-Authenticate"], "Bearer")
                    self.assertEqual(response.get_json(), {"error": "unauthorized"})

        self.assertEqual(self.get_course_notices(), [])

    def test_routes_answer_503_when_the_service_has_no_token(self) -> None:
        app = create_app({"TESTING": True, "ATEMPO_SQLITE_SERVICE_TOKEN": None})
        client = app.test_client()

        responses = [
            client.post(NOTICES_PATH, json=late_write(), headers=AUTHORIZED),
            client.get(f"{NOTICES_PATH}?courseId={COURSE_ID}", headers=AUTHORIZED),
            client.post(LOOKUP_PATH, json={"studentId": STUDENT_ID}, headers=AUTHORIZED),
        ]

        for response in responses:
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.get_json(), {"error": "service_unavailable"})
        self.assertEqual(self.get_course_notices(), [])

    def test_a_new_notice_is_stored_as_201_and_the_same_id_as_200(self) -> None:
        created = self.client.post(NOTICES_PATH, json=late_write(), headers=AUTHORIZED)
        repeated = self.client.post(NOTICES_PATH, json=late_write(), headers=AUTHORIZED)

        self.assertEqual(created.status_code, 201)
        self.assertEqual(repeated.status_code, 200)
        self.assertEqual(created.get_json(), repeated.get_json())
        self.assertEqual(
            created.get_json(),
            {
                "id": NOTICE_ID,
                "courseId": COURSE_ID,
                "studentId": STUDENT_ID,
                "kind": "late",
                "date": "2026-12-14",
                "arrivalTime": "09:30",
                "reason": REASON,
                "createdAt": "2026-12-13T08:00:00.000Z",
            },
        )
        self.assertEqual(created.headers["Cache-Control"], "no-store")
        self.assertEqual(len(self.get_course_notices()), 1)

    def test_same_id_with_other_content_returns_the_stored_notice(self) -> None:
        self.client.post(NOTICES_PATH, json=late_write(), headers=AUTHORIZED)

        response = self.client.post(
            NOTICES_PATH, json=late_write(reason="Otro motivo"), headers=AUTHORIZED
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["reason"], REASON)

    def test_absence_has_no_arrival_time_and_no_reason_is_null(self) -> None:
        absence = {
            "id": OTHER_NOTICE_ID,
            "courseId": COURSE_ID,
            "studentId": STUDENT_ID,
            "kind": "absence",
            "date": "2026-12-14",
            "arrivalTime": None,
            "reason": None,
            "createdAt": "2026-12-13T09:00:00.000Z",
        }

        response = self.client.post(NOTICES_PATH, json=absence, headers=AUTHORIZED)

        self.assertEqual(response.status_code, 201)
        self.assertIsNone(response.get_json()["arrivalTime"])
        self.assertIsNone(response.get_json()["reason"])

    def test_invalid_notices_are_refused_without_echoing_the_reason(self) -> None:
        invalid_bodies = [
            late_write(arrivalTime=None),
            late_write(kind="absence"),
            late_write(kind="cualquiera"),
            late_write(date="2026-1-1"),
            late_write(extra="campo de más"),
            late_write(id="no-es-un-uuid"),
            late_write(createdAt="2026-12-13 08:00:00"),
        ]

        for body in invalid_bodies:
            with self.subTest(body=sorted(body)):
                response = self.client.post(NOTICES_PATH, json=body, headers=AUTHORIZED)

                self.assertEqual(response.status_code, 400)
                self.assertNotIn(REASON, response.get_data(as_text=True))
        self.assertEqual(self.get_course_notices(), [])

    def test_course_list_returns_the_class_notices_in_order(self) -> None:
        self.client.post(NOTICES_PATH, json=late_write(), headers=AUTHORIZED)
        self.client.post(
            NOTICES_PATH,
            json=late_write(
                id=OTHER_NOTICE_ID,
                studentId=OTHER_STUDENT_ID,
                kind="absence",
                arrivalTime=None,
                reason=None,
                date="2026-12-15",
                createdAt="2026-12-13T07:00:00.000Z",
            ),
            headers=AUTHORIZED,
        )

        response = self.client.get(f"{NOTICES_PATH}?courseId={COURSE_ID}", headers=AUTHORIZED)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(
            [item["id"] for item in response.get_json()], [OTHER_NOTICE_ID, NOTICE_ID]
        )

    def test_student_lookup_returns_only_that_students_notices(self) -> None:
        self.client.post(NOTICES_PATH, json=late_write(), headers=AUTHORIZED)
        self.client.post(
            NOTICES_PATH,
            json=late_write(id=OTHER_NOTICE_ID, studentId=OTHER_STUDENT_ID),
            headers=AUTHORIZED,
        )

        response = self.client.post(
            LOOKUP_PATH, json={"studentId": STUDENT_ID}, headers=AUTHORIZED
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual([item["id"] for item in response.get_json()], [NOTICE_ID])

    def test_empty_course_and_missing_course_parameter(self) -> None:
        empty = self.client.get(f"{NOTICES_PATH}?courseId=sin-clase", headers=AUTHORIZED)
        missing = self.client.get(NOTICES_PATH, headers=AUTHORIZED)

        self.assertEqual(empty.status_code, 200)
        self.assertEqual(empty.get_json(), [])
        self.assertEqual(missing.status_code, 400)

    def test_store_failure_answers_503_and_logs_only_the_code(self) -> None:
        failure = build_error("sqlite", "unmapped")

        with patch("api_sqlite.student_notices.add_student_notice", side_effect=failure):
            with self.assertLogs(self.app.logger, level="ERROR") as logs:
                response = self.client.post(NOTICES_PATH, json=late_write(), headers=AUTHORIZED)

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json(), {"error": "database unavailable"})
        self.assertIn(failure.id, "\n".join(logs.output))
        for value in [REASON, STUDENT_ID, "2026-12-14", "09:30", NOTICE_ID]:
            self.assertNotIn(value, "\n".join(logs.output))

    def get_course_notices(self) -> list[dict[str, object]]:
        response = self.client.get(f"{NOTICES_PATH}?courseId={COURSE_ID}", headers=AUTHORIZED)
        return response.get_json()
