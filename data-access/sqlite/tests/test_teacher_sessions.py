import unittest

from data_access_sqlite import (
    add_attendance,
    add_session,
    retrieve_all_attendances,
    retrieve_all_sessions,
)
from data_access_sqlite.teacher_sessions import (
    TeacherSessionAttendance,
    find_teacher_session,
    list_teacher_session_attendances,
    save_teacher_session,
)

from helpers import close_memory_db, open_memory_db, valid_attendance, valid_session_input


class TeacherSessionStorageTests(unittest.TestCase):
    def test_attendance_projection_selects_one_exact_match_per_session(self) -> None:
        open_memory_db()
        self.addCleanup(close_memory_db)
        session_id = "session-2026-12-11"
        starts_at = "2026-12-11T09:00:00+02:00"
        student_id = "student-'ada"
        similar_student_id = "student-'ada-lopez"
        pending = {"studentId": student_id, "checkedInAt": None, "status": "pending"}
        present = {
            **pending,
            "checkedInAt": "2026-12-11T09:05:00+02:00",
            "status": "present",
        }
        other_marks = [
            {**pending, "studentId": f"student-{number}"} for number in range(9)
        ]
        similar_mark = {**pending, "studentId": similar_student_id, "status": "absent"}
        revision = None

        for earlier, latest in [(pending, present), (present, pending)]:
            with self.subTest(latest_status=latest["status"]):
                # The exact matches are at indices 2 and 10 in the saved array.
                records = [
                    *other_marks[:2],
                    earlier,
                    *other_marks[2:],
                    latest,
                    similar_mark,
                ]
                saved = save_teacher_session({
                    "session_id": session_id,
                    "state": "open",
                    "revision": revision,
                    "payload": {
                        "session": {"id": session_id, "startsAt": starts_at},
                        "openedAt": None,
                        "records": records,
                    },
                })
                revision = saved.revision
                self.assertEqual(
                    list_teacher_session_attendances({"student_id": student_id}),
                    [
                        TeacherSessionAttendance(
                            session_id, starts_at, latest["checkedInAt"], latest["status"]
                        )
                    ],
                )

        self.assertEqual(
            list_teacher_session_attendances({"student_id": similar_student_id}),
            [TeacherSessionAttendance(session_id, starts_at, None, "absent")],
        )
        self.assertEqual(list_teacher_session_attendances({"student_id": "student"}), [])

    def test_demo_storage_preserves_operational_sessions_and_attendances(self) -> None:
        open_memory_db()
        self.addCleanup(close_memory_db)
        session = add_session({"session": valid_session_input})["session"]
        attendance = add_attendance({
            "attendance": {**valid_attendance, "session_id": session.id},
        })["attendance"]

        demo_id = "session-2026-12-11"
        demo_payload = {"session": {"id": demo_id}, "openedAt": None, "records": []}
        written = save_teacher_session({
            "session_id": demo_id,
            "state": "scheduled",
            "revision": None,
            "payload": demo_payload,
        })

        self.assertEqual(retrieve_all_sessions()["sessions"], [session])
        self.assertEqual(retrieve_all_attendances()["attendances"], [attendance])
        stored = find_teacher_session({"session_id": demo_id})
        self.assertEqual(stored, written)
        self.assertEqual(written.payload, demo_payload)
