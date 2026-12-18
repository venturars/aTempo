import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import event

from data_access_sqlite import (
    ValidationError,
    add_attendance,
    add_session,
    reset_pool,
    retrieve_session_with_attendances,
)
from data_access_sqlite.sqlite.bootstrap import bootstrap_operational_schema
from data_access_sqlite.sqlite.pool import get_engine, query
from data_access_sqlite.teacher_sessions import (
    find_check_in_receipt,
    find_teacher_session,
    save_teacher_session,
)

from helpers import (
    OTHER_ID,
    SCHEMA_PATH,
    SESSION_ID,
    valid_attendance,
    valid_session_input,
)


class OperationalSchemaTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.database_path = Path(directory.name) / "service.sqlite"
        environment = patch.dict(os.environ, {
            "SQLITE_DATABASE_URL": f"sqlite:///{self.database_path.as_posix()}",
        })
        environment.start()
        self.addCleanup(environment.stop)
        reset_pool()
        self.addCleanup(reset_pool)

    def run_bootstrap(self, schema: Path = SCHEMA_PATH) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, "-m", "data_access_sqlite.sqlite.bootstrap", str(schema)],
            cwd=self.database_path.parent,
            capture_output=True,
            text=True,
            timeout=10,
        )

    def bootstrap(self) -> None:
        result = self.run_bootstrap()
        self.assertEqual(result.returncode, 0, result.stderr)

    def table_definitions(self) -> dict[str, str]:
        with closing(sqlite3.connect(self.database_path)) as database:
            return dict(database.execute(
                "SELECT name, sql FROM sqlite_schema WHERE type = 'table'"
            ))

    def test_bootstrap_initializes_new_database(self) -> None:
        self.assertFalse(self.database_path.exists())
        self.bootstrap()
        definitions = self.table_definitions()
        self.assertEqual(set(definitions), {"session", "attendance"})

        session = add_session({"session": valid_session_input})["session"]
        attendance = add_attendance({
            "attendance": {**valid_attendance, "session_id": session.id},
        })["attendance"]
        reset_pool()
        file_url = f"sqlite:///{self.database_path.as_uri()}?mode=rw&uri=true"
        with patch.dict(os.environ, {"SQLITE_DATABASE_URL": file_url}):
            self.bootstrap()

        self.assertEqual(self.table_definitions(), definitions)
        self.assertEqual(
            retrieve_session_with_attendances({"id": session.id}),
            {"session": session, "attendances": [attendance]},
        )

    def test_cli_rejects_in_memory_database_urls(self) -> None:
        for url in (
            "sqlite://",
            "sqlite:///:memory:",
            "sqlite:///file::memory:?cache=shared&uri=true",
            "sqlite:///file:%3Amemory%3A?uri=true",
            "sqlite:///file:operational-test?mode=memory&uri=true",
        ):
            with self.subTest(url=url):
                with patch.dict(os.environ, {"SQLITE_DATABASE_URL": url}):
                    result = self.run_bootstrap()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("base en disco", result.stderr)
                self.assertIn("Flask", result.stderr)

    def test_cli_rejects_memdb_even_when_its_name_matches_an_existing_file(self) -> None:
        uri = f"{self.database_path.as_uri()}?vfs=memdb"
        try:
            connection = sqlite3.connect(uri, uri=True)
        except sqlite3.OperationalError as error:
            if "no such vfs: memdb" in str(error):
                self.skipTest("SQLite does not provide the memdb VFS")
            raise
        connection.close()

        with closing(sqlite3.connect(self.database_path)) as database, database:
            database.execute("CREATE TABLE disk_marker (id INTEGER)")
        definitions = self.table_definitions()

        with patch.dict(os.environ, {"SQLITE_DATABASE_URL": f"sqlite:///{uri}&uri=true"}):
            result = self.run_bootstrap()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("base en disco", result.stderr)
        self.assertIn("Flask", result.stderr)
        self.assertEqual(self.table_definitions(), definitions)

    @unittest.skipIf(os.name == "nt", "Windows does not allow colons in filenames")
    def test_cli_initializes_a_real_file_whose_name_starts_with_memory(self) -> None:
        filename = ":memory:.sqlite"
        url = f"sqlite:///file:{filename}?uri=true"
        with patch.dict(os.environ, {"SQLITE_DATABASE_URL": url}):
            self.bootstrap()

        path = self.database_path.with_name(filename)
        with closing(sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True)) as database:
            tables = database.execute("SELECT name FROM sqlite_schema WHERE type = 'table'")
            self.assertCountEqual(tables, [("session",), ("attendance",)])

    def test_in_process_bootstrap_keeps_the_in_memory_database_readable(self) -> None:
        with patch.dict(os.environ, {"SQLITE_DATABASE_URL": "sqlite:///:memory:"}):
            bootstrap_operational_schema(SCHEMA_PATH)
            session = add_session({"session": valid_session_input})["session"]
            self.assertEqual(
                retrieve_session_with_attendances({"id": session.id}),
                {"session": session, "attendances": []},
            )

    def test_bootstrap_reuses_existing_service_database(self) -> None:
        session_id = "panel-session"
        starts_at = "2026-01-01T10:00:00.000Z"
        checked_in_at = "2026-01-01T10:05:00.000Z"
        receipt_lookup = {
            "student_id": "panel-student",
            "attempt_id": "first-attempt",
            "session_id": session_id,
        }
        saved_session = save_teacher_session({
            "session_id": session_id,
            "state": "open",
            "revision": None,
            "payload": {"session": {"id": session_id, "startsAt": starts_at}},
            "receipt": {
                "student_id": receipt_lookup["student_id"],
                "attempt_id": receipt_lookup["attempt_id"],
                "status": "present",
                "checked_in_at": checked_in_at,
                "updated_at": checked_in_at,
            },
        })
        panel_definitions = self.table_definitions()
        self.assertEqual(set(panel_definitions), {"teacher_sessions", "check_in_receipts", "attendance_fences"})
        expected_receipt = {
            "session_id": session_id,
            "starts_at": starts_at,
            "status": "present",
            "checked_in_at": checked_in_at,
            "updated_at": checked_in_at,
        }

        reset_pool()
        self.bootstrap()
        session = add_session({"session": valid_session_input})["session"]
        attendance = add_attendance({
            "attendance": {**valid_attendance, "session_id": session.id},
        })["attendance"]
        reset_pool()
        self.bootstrap()

        definitions = self.table_definitions()
        self.assertEqual(set(definitions), {*panel_definitions, "session", "attendance"})
        for name, definition in panel_definitions.items():
            self.assertEqual(definitions[name], definition)
        self.assertEqual(find_teacher_session({"session_id": session_id}), saved_session)
        self.assertEqual(find_check_in_receipt(receipt_lookup), expected_receipt)
        self.assertEqual(
            retrieve_session_with_attendances({"id": session.id}),
            {"session": session, "attendances": [attendance]},
        )

    def test_bootstrap_preserves_existing_operational_definition(self) -> None:
        self.bootstrap()
        query("ALTER TABLE session ADD COLUMN legacy_room INTEGER CHECK (legacy_room > 0)")
        session = add_session({"session": valid_session_input})["session"]
        query("UPDATE session SET legacy_room = 3 WHERE id = :id", {"id": session.id})
        definitions = self.table_definitions()

        reset_pool()
        self.bootstrap()

        self.assertEqual(self.table_definitions(), definitions)
        self.assertEqual(
            query("SELECT legacy_room FROM session WHERE id = :id", {"id": session.id}).rows,
            [{"legacy_room": 3}],
        )

    def test_bootstrap_rolls_back_an_incomplete_or_invalid_schema(self) -> None:
        schema = self.database_path.with_name("invalid.sql")
        for script, error_id in (
            ("CREATE TABLE session (id TEXT);", "sqlite.not_created"),
            ("CREATE TABLE session (id TEXT); INVALID SQL;", "sqlite.unmapped"),
        ):
            with self.subTest(error_id=error_id):
                schema.write_text(script, encoding="utf-8")
                result = self.run_bootstrap(schema)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(error_id, result.stderr)
                self.assertEqual(self.table_definitions(), {})

    def test_compound_read_rejects_an_invalid_id_before_opening_sqlite(self) -> None:
        with self.assertRaises(ValidationError) as caught:
            retrieve_session_with_attendances({"id": "invalid-uuid"})

        self.assertEqual(caught.exception.id, "session.id.uuid")
        self.assertFalse(self.database_path.exists())

    def test_compound_read_returns_only_the_requested_sessions_attendances(self) -> None:
        self.bootstrap()
        session = add_session({"session": valid_session_input})["session"]
        other_session = add_session({"session": valid_session_input})["session"]
        self.assertEqual(
            retrieve_session_with_attendances({"id": session.id}),
            {"session": session, "attendances": []},
        )
        attendance = add_attendance({
            "attendance": {**valid_attendance, "session_id": session.id},
        })["attendance"]
        absent = add_attendance({
            "attendance": {
                "session_id": session.id,
                "student_id": OTHER_ID,
                "status": "absent",
                "check_in_method": None,
                "checked_in_at": None,
            },
        })["attendance"]
        add_attendance({
            "attendance": {**valid_attendance, "session_id": other_session.id},
        })

        result = retrieve_session_with_attendances({"id": session.id.upper()})
        self.assertEqual(result["session"], session)
        self.assertCountEqual(result["attendances"], [attendance, absent])
        self.assertEqual(
            retrieve_session_with_attendances({"id": SESSION_ID}),
            {"session": None, "attendances": []},
        )

    def test_compound_read_keeps_one_snapshot_during_a_concurrent_write(self) -> None:
        self.bootstrap()
        with closing(sqlite3.connect(self.database_path, timeout=0)) as writer:
            self.assertEqual(writer.execute("PRAGMA journal_mode=WAL").fetchone(), ("wal",))
            session = add_session({"session": valid_session_input})["session"]
            attendance = add_attendance({
                "attendance": {**valid_attendance, "session_id": session.id},
            })["attendance"]
            new_expected_count = 23

            def commit_after_session_read(_connection, _cursor, statement, *_args) -> None:
                if "FROM session" not in statement:
                    return
                # La segunda conexión confirma la escritura entre las dos consultas.
                with writer:
                    writer.execute(
                        "UPDATE session SET expected_count = ? WHERE id = ?",
                        (new_expected_count, session.id),
                    )
                    writer.execute(
                        "UPDATE attendance SET status = ? WHERE session_id = ?",
                        ("present_late", session.id),
                    )

            engine = get_engine()
            event.listen(engine, "after_cursor_execute", commit_after_session_read)
            try:
                result = retrieve_session_with_attendances({"id": session.id})
            finally:
                event.remove(engine, "after_cursor_execute", commit_after_session_read)

        self.assertEqual(result, {"session": session, "attendances": [attendance]})
        updated = retrieve_session_with_attendances({"id": session.id})
        self.assertEqual(updated, {
            "session": session.model_copy(update={"expected_count": new_expected_count}),
            "attendances": [attendance.model_copy(update={"status": "present_late"})],
        })


if __name__ == "__main__":
    unittest.main()
