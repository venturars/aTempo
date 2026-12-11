import unittest

from data_access_sqlite import (
    add_attendance,
    add_session,
    retrieve_all_attendances,
    retrieve_all_sessions,
)
from data_access_sqlite.teacher_sessions import find_teacher_session, save_teacher_session

from helpers import close_memory_db, open_memory_db, valid_attendance, valid_session_input


class TeacherSessionStorageTests(unittest.TestCase):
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
