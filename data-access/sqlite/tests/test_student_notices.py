import unittest

from data_access_sqlite import PersistenceError
from data_access_sqlite.student_notices import (
    add_student_notice,
    list_student_notices_by_course,
    list_student_notices_by_student,
)

from helpers import COURSE_ID, OTHER_ID, STUDENT_ID, close_memory_db, open_memory_db

NOTICE_ID = "5c0f0a2e-1b7a-4c3d-9e8f-0a1b2c3d4e5f"
OTHER_NOTICE_ID = "6d1e1b3f-2c8b-4d4e-8f9a-1b2c3d4e5f60"
LATE_NOTICE = {
    "id": NOTICE_ID,
    "course_id": COURSE_ID,
    "student_id": STUDENT_ID,
    "kind": "late",
    "date": "2026-12-14",
    "arrival_time": "09:30",
    "reason": "Tren retrasado",
    "created_at": "2026-12-13T08:00:00.000Z",
}


def notice(**changes: object) -> dict[str, object]:
    return {**LATE_NOTICE, **changes}


class StudentNoticeStorageTests(unittest.TestCase):
    def setUp(self) -> None:
        open_memory_db()
        self.addCleanup(close_memory_db)

    def test_add_stores_the_notice_once_per_id(self) -> None:
        first = add_student_notice(LATE_NOTICE)
        second = add_student_notice(LATE_NOTICE)

        self.assertTrue(first.created)
        self.assertFalse(second.created)
        self.assertEqual(first.notice, second.notice)
        self.assertEqual(len(list_student_notices_by_student({"student_id": STUDENT_ID})), 1)

    def test_same_id_with_other_content_keeps_the_stored_notice(self) -> None:
        add_student_notice(LATE_NOTICE)

        result = add_student_notice(notice(reason="Otro motivo", arrival_time="09:45"))

        self.assertFalse(result.created)
        self.assertEqual(result.notice["reason"], "Tren retrasado")
        self.assertEqual(result.notice["arrival_time"], "09:30")

    def test_absence_without_arrival_time_or_reason_is_stored_as_null(self) -> None:
        absence = {
            **LATE_NOTICE,
            "id": OTHER_NOTICE_ID,
            "kind": "absence",
            "arrival_time": None,
            "reason": None,
        }

        result = add_student_notice(absence)

        self.assertIsNone(result.notice["arrival_time"])
        self.assertIsNone(result.notice["reason"])
        self.assertEqual(result.notice["kind"], "absence")

    def test_schema_refuses_a_late_notice_without_arrival_time(self) -> None:
        with self.assertRaises(PersistenceError):
            add_student_notice(notice(arrival_time=None))

    def test_schema_refuses_an_absence_with_arrival_time(self) -> None:
        absence_with_time = notice(id=OTHER_NOTICE_ID, kind="absence", reason=None)

        with self.assertRaises(PersistenceError):
            add_student_notice(absence_with_time)

    def test_two_notices_for_the_same_student_and_day_are_both_kept(self) -> None:
        add_student_notice(LATE_NOTICE)
        add_student_notice(
            notice(
                id=OTHER_NOTICE_ID,
                kind="absence",
                arrival_time=None,
                reason=None,
                created_at="2026-12-13T09:00:00.000Z",
            )
        )

        notices = list_student_notices_by_student({"student_id": STUDENT_ID})

        self.assertEqual([item["id"] for item in notices], [OTHER_NOTICE_ID, NOTICE_ID])

    def test_course_list_orders_by_class_date_then_reception_descending(self) -> None:
        add_student_notice(notice(id=NOTICE_ID, date="2026-12-14", created_at="2026-12-13T08:00:00.000Z"))
        add_student_notice(notice(id=OTHER_NOTICE_ID, date="2026-12-15", created_at="2026-12-13T07:00:00.000Z"))
        add_student_notice(
            notice(
                id="7e2f2c4a-3d9c-4e5f-8a0b-2c3d4e5f6071",
                date="2026-12-14",
                created_at="2026-12-13T09:00:00.000Z",
            )
        )

        notices = list_student_notices_by_course({"course_id": COURSE_ID})

        self.assertEqual(
            [(item["date"], item["created_at"]) for item in notices],
            [
                ("2026-12-15", "2026-12-13T07:00:00.000Z"),
                ("2026-12-14", "2026-12-13T09:00:00.000Z"),
                ("2026-12-14", "2026-12-13T08:00:00.000Z"),
            ],
        )

    def test_lists_return_only_the_requested_course_and_student(self) -> None:
        add_student_notice(LATE_NOTICE)
        add_student_notice(notice(id=OTHER_NOTICE_ID, student_id=OTHER_ID))
        add_student_notice(notice(id="7e2f2c4a-3d9c-4e5f-8a0b-2c3d4e5f6071", course_id="otro-curso"))

        by_course = list_student_notices_by_course({"course_id": COURSE_ID})
        by_student = list_student_notices_by_student({"student_id": OTHER_ID})

        self.assertEqual([item["id"] for item in by_course], [OTHER_NOTICE_ID, NOTICE_ID])
        self.assertEqual([item["id"] for item in by_student], [OTHER_NOTICE_ID])

    def test_empty_lists_are_empty_not_errors(self) -> None:
        self.assertEqual(list_student_notices_by_course({"course_id": "sin-clase"}), [])
        self.assertEqual(list_student_notices_by_student({"student_id": "sin-alumno"}), [])
