"""Behavioral tests for the SQLite health endpoint and its API docs."""

import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from data_access_sqlite import reset_pool

from api_sqlite.app import create_app


class HealthEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(temporary_directory.cleanup)
        self.database_path = Path(temporary_directory.name) / "health.sqlite"

        environment = patch.dict(
            os.environ, {"SQLITE_DATABASE_URL": f"sqlite:///{self.database_path}"}
        )
        environment.start()
        self.addCleanup(environment.stop)

        reset_pool()
        self.addCleanup(reset_pool)

        self.app = create_app({"TESTING": True})
        self.client = self.app.test_client()

    def use_database_url(self, url: str | None) -> None:
        """Point the pool at another URL, or remove the variable with None."""
        if url is None:
            os.environ.pop("SQLITE_DATABASE_URL", None)
        else:
            os.environ["SQLITE_DATABASE_URL"] = url
        reset_pool()

    def test_health_confirms_sqlite_without_creating_tables(self) -> None:
        self.assertFalse(self.database_path.exists())
        response = self.client.get("/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"status": "ok"})
        reset_pool()
        connection = sqlite3.connect(self.database_path)
        self.addCleanup(connection.close)
        table_names = connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        ).fetchall()
        self.assertEqual(table_names, [])

    def test_health_accepts_existing_databases_with_or_without_tables(self) -> None:
        for filename, setup_sql in (
            ("empty.sqlite", "VACUUM"),
            ("with-table.sqlite", "CREATE TABLE health_probe (value INTEGER)"),
        ):
            with self.subTest(database=filename):
                path = self.database_path.with_name(filename)
                connection = sqlite3.connect(path)
                self.addCleanup(connection.close)
                connection.executescript(setup_sql)
                self.use_database_url(f"sqlite:///{path}")

                response = self.client.get("/health")

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.get_json(), {"status": "ok"})

    def test_health_accepts_an_in_memory_database(self) -> None:
        self.use_database_url("sqlite:///:memory:")

        response = self.client.get("/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"status": "ok"})

    def test_non_database_file_returns_service_unavailable_and_logs_code(self) -> None:
        self.database_path.write_text("This file is plain text.", encoding="utf-8")

        with self.assertLogs(self.app.logger, level="ERROR") as logs:
            response = self.client.get("/health")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json(), {"error": "database unavailable"})
        self.assertEqual(len(logs.records), 1)
        self.assertIsNone(logs.records[0].exc_info)
        self.assertIn("código sqlite.unmapped", logs.output[0])
        self.assertNotIn(str(self.database_path), logs.output[0])

    def test_missing_database_url_returns_service_unavailable_and_logs_code(
        self,
    ) -> None:
        self.use_database_url(None)

        with self.assertLogs(self.app.logger, level="ERROR") as logs:
            response = self.client.get("/health")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json(), {"error": "database unavailable"})
        self.assertEqual(len(logs.records), 1)
        self.assertEqual(logs.records[0].levelname, "ERROR")
        self.assertIn(
            "código sqlite.SQLITE_DATABASE_URL.missing_env", logs.output[0]
        )

    def test_unopenable_database_returns_service_unavailable_and_logs_code(
        self,
    ) -> None:
        missing_directory = self.database_path.parent / "missing"
        unopenable_path = missing_directory / "health.sqlite"
        self.use_database_url(f"sqlite:///{unopenable_path}")

        with self.assertLogs(self.app.logger, level="ERROR") as logs:
            response = self.client.get("/health")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json(), {"error": "database unavailable"})
        self.assertEqual(len(logs.records), 1)
        record = logs.records[0]
        self.assertEqual(record.levelname, "ERROR")
        self.assertIsNone(record.exc_info)
        line = logs.output[0]
        self.assertIn("código sqlite.unmapped", line)
        self.assertNotIn(str(missing_directory), line)
        self.assertNotIn("health.sqlite", line)
        self.assertNotIn("unable to open", line.lower())

    def test_non_sqlite_url_returns_service_unavailable_without_logging_url(
        self,
    ) -> None:
        self.use_database_url("postgresql://health_user:health_secret@db/atempo")

        with self.assertLogs(self.app.logger, level="ERROR") as logs:
            response = self.client.get("/health")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json(), {"error": "database unavailable"})
        self.assertEqual(len(logs.records), 1)
        self.assertIsNone(logs.records[0].exc_info)
        line = logs.output[0]
        self.assertIn("código sqlite.SQLITE_DATABASE_URL.not_sqlite", line)
        self.assertNotIn("postgresql://", line)
        self.assertNotIn("health_user", line)
        self.assertNotIn("health_secret", line)

    def test_unknown_sqlite_driver_returns_service_unavailable_and_logs_code(
        self,
    ) -> None:
        self.app.config["TESTING"] = False
        for url in (
            f"sqlite+missingdriver:///{self.database_path}",
            "sqlite+dml:///:memory:",
        ):
            with self.subTest(url=url):
                self.use_database_url(url)
                with self.assertLogs(self.app.logger, level="DEBUG") as logs:
                    response = self.client.get("/health")

                self.assertEqual(response.status_code, 503)
                self.assertEqual(response.get_json(), {"error": "database unavailable"})
                self.assertEqual(len(logs.records), 1)
                record = logs.records[0]
                self.assertEqual(record.levelname, "ERROR")
                self.assertIsNone(record.exc_info)
                self.assertEqual(len(logs.output[0].splitlines()), 1)
                self.assertEqual(
                    record.getMessage(),
                    "SQLite health unavailable: código sqlite.SQLITE_DATABASE_URL.invalid_url",
                )

    def test_second_driver_separator_returns_service_unavailable_and_logs_code(
        self,
    ) -> None:
        self.app.config["TESTING"] = False
        url = "sqlite+pysqlite+typo:///:memory:"
        self.use_database_url(url)

        with self.assertLogs(self.app.logger, level="ERROR") as logs:
            response = self.client.get("/health")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json(), {"error": "database unavailable"})
        self.assertEqual(len(logs.records), 1)
        line = logs.output[0]
        self.assertIn("código sqlite.SQLITE_DATABASE_URL.invalid_url", line)
        self.assertNotIn(url, line)
        self.assertNotIn("pysqlite+typo", line)

    def test_health_accepts_a_single_driver_separator(self) -> None:
        self.use_database_url("sqlite+pysqlite:///:memory:")

        response = self.client.get("/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"status": "ok"})

    def test_extra_json_field_is_rejected_before_database_access(self) -> None:
        with patch("api_sqlite.health.check") as database_check:
            response = self.client.get("/health", json={"unexpected": True})

        self.assertEqual(response.status_code, 400)
        database_check.assert_not_called()

    def test_malformed_json_is_rejected_before_database_access(self) -> None:
        with patch("api_sqlite.health.check") as database_check:
            response = self.client.get(
                "/health", data="{", content_type="application/json"
            )

        self.assertEqual(response.status_code, 400)
        database_check.assert_not_called()

    def test_unexpected_error_is_not_turned_into_service_unavailable(self) -> None:
        unexpected_error = RuntimeError("unexpected failure")

        with (
            patch("api_sqlite.health.check", side_effect=unexpected_error),
            patch.object(self.app.logger, "error") as log_error,
        ):
            with self.assertRaises(RuntimeError) as raised:
                self.client.get("/health")

        self.assertIs(raised.exception, unexpected_error)
        log_error.assert_not_called()

    def test_swagger_ui_openapi_json_and_assets_are_served(self) -> None:
        docs_response = self.client.get("/docs")
        openapi_response = self.client.get("/docs-json")

        self.assertEqual(docs_response.status_code, 200)
        self.assertIn(b"swagger-ui", docs_response.data.lower())
        self.assertEqual(openapi_response.status_code, 200)
        openapi = openapi_response.get_json()
        self.assertIn("/health", openapi["paths"])
        health_operation = openapi["paths"]["/health"]["get"]
        self.assertEqual(health_operation["tags"], ["health"])
        self.assertNotIn("requestBody", health_operation)

        swagger_asset = self.client.get("/flasgger_static/swagger-ui-bundle.js")
        self.assertEqual(swagger_asset.status_code, 200)
        self.assertGreater(len(swagger_asset.data), 0)
        swagger_asset.close()


if __name__ == "__main__":
    unittest.main()
