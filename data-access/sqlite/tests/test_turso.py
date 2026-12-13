"""Pruebas de la base de Turso por HTTP con un transporte simulado."""

import os
import unittest
from unittest.mock import patch

from atempo_errors import AtempoError

from data_access_sqlite import ConfigurationError, PersistenceError, check
from data_access_sqlite.sqlite import pool
from data_access_sqlite.sqlite.pool import query, reset_pool, with_transaction
from data_access_sqlite.sqlite.turso import (
    TursoClient,
    TursoError,
    bind_named,
    decode_value,
    is_turso_url,
    pipeline_url,
)

TURSO_URL = "libsql://atempo-test.example.invalid"


def ok_result(cols=(), rows=(), affected=0):
    return {
        "type": "ok",
        "response": {
            "type": "execute",
            "result": {
                "cols": [{"name": name} for name in cols],
                "rows": [list(row) for row in rows],
                "affected_row_count": affected,
            },
        },
    }


def ok_close():
    return {"type": "ok", "response": {"type": "close"}}


class FakeTurso:
    """Guarda cada petición y responde según la primera palabra del SQL."""

    def __init__(self, answers=None, fail_sql=None):
        self.bodies = []
        self.answers = answers or {}
        self.fail_sql = fail_sql

    def __call__(self, body):
        self.bodies.append(body)
        sent = body["requests"][0].get("stmt", {}).get("sql", "")
        if self.fail_sql and sent.startswith(self.fail_sql[0]):
            return {
                "baton": None,
                "results": [
                    {
                        "type": "error",
                        "error": {
                            "message": self.fail_sql[1],
                            "code": self.fail_sql[2],
                        },
                    }
                ],
            }
        result = self.answers.get(sent.split()[0], ok_result())
        closes = len(body["requests"]) > 1
        return {
            # Con close el servidor cierra el flujo y no devuelve baton.
            "baton": None if closes else (body.get("baton") or "baton-1"),
            "results": [result] + ([ok_close()] if closes else []),
        }


class TursoClientTests(unittest.TestCase):
    def test_named_parameters_become_positional_in_order(self) -> None:
        sql, args = bind_named(
            "SELECT 1 WHERE a = :a AND b = :b OR c = :a",
            {"a": "x", "b": 2, "c": None},
        )
        self.assertEqual(sql, "SELECT 1 WHERE a = ? AND b = ? OR c = ?")
        self.assertEqual(
            args,
            [
                {"type": "text", "value": "x"},
                {"type": "integer", "value": "2"},
                {"type": "text", "value": "x"},
            ],
        )

    def test_times_and_json_paths_are_not_parameters(self) -> None:
        sql, args = bind_named("SELECT '08:00', json_extract(p, '$.a.b')", {})
        self.assertEqual(sql, "SELECT '08:00', json_extract(p, '$.a.b')")
        self.assertEqual(args, [])

    def test_missing_parameter_is_a_programming_error(self) -> None:
        with self.assertRaises(KeyError):
            bind_named("SELECT :missing", {})

    def test_decodes_hrana_cells(self) -> None:
        self.assertIsNone(decode_value({"type": "null"}))
        self.assertEqual(decode_value({"type": "integer", "value": "7"}), 7)
        self.assertEqual(decode_value({"type": "float", "value": 1.5}), 1.5)
        self.assertEqual(decode_value({"type": "text", "value": "hola"}), "hola")
        self.assertEqual(
            decode_value({"type": "blob", "base64": "AQI="}), b"\x01\x02"
        )

    def test_url_helpers_recognise_turso(self) -> None:
        self.assertTrue(is_turso_url(TURSO_URL))
        self.assertTrue(is_turso_url("https://example.invalid"))
        self.assertFalse(is_turso_url("sqlite:////var/lib/atempo/api.sqlite"))
        self.assertEqual(
            pipeline_url("libsql://db.example.invalid/"),
            "https://db.example.invalid/v2/pipeline",
        )

    def test_execute_returns_rows_as_dicts(self) -> None:
        fake = FakeTurso(
            answers={
                "SELECT": ok_result(
                    cols=["id", "n"],
                    rows=[[{"type": "text", "value": "a"}, {"type": "integer", "value": "1"}]],
                )
            }
        )
        client = TursoClient(TURSO_URL, "token", send=fake)

        rows, rowcount, baton = client.execute("SELECT id, n FROM t WHERE id = :id", {"id": "a"})

        self.assertEqual(rows, [{"id": "a", "n": 1}])
        self.assertEqual(rowcount, 1)
        self.assertIsNone(baton)
        sent = fake.bodies[0]["requests"][0]["stmt"]
        self.assertEqual(sent["sql"], "SELECT id, n FROM t WHERE id = ?")
        self.assertEqual(sent["args"], [{"type": "text", "value": "a"}])

    def test_server_errors_keep_code_and_statement(self) -> None:
        fake = FakeTurso(fail_sql=("INSERT", "UNIQUE constraint failed: session.id", "SQLITE_CONSTRAINT_UNIQUE"))
        client = TursoClient(TURSO_URL, "token", send=fake)

        with self.assertRaises(TursoError) as raised:
            client.execute("INSERT INTO session VALUES (1)")

        self.assertEqual(raised.exception.code, "SQLITE_CONSTRAINT_UNIQUE")
        self.assertIn("UNIQUE", str(raised.exception))


class TursoPoolTests(unittest.TestCase):
    def setUp(self) -> None:
        environment = patch.dict(
            os.environ,
            {"SQLITE_DATABASE_URL": TURSO_URL, "TURSO_AUTH_TOKEN": "test-token"},
        )
        environment.start()
        self.addCleanup(environment.stop)
        reset_pool()
        self.addCleanup(reset_pool)

    def use_fake(self, fake: FakeTurso) -> None:
        pool._remote = TursoClient(TURSO_URL, "test-token", send=fake)

    def test_check_queries_the_remote_database(self) -> None:
        fake = FakeTurso()
        self.use_fake(fake)

        self.assertEqual(check(), {"ok": True})
        self.assertTrue(fake.bodies[0]["requests"][0]["stmt"]["sql"].startswith("SELECT name"))

    def test_transaction_keeps_the_baton_and_commits(self) -> None:
        fake = FakeTurso()
        self.use_fake(fake)

        with_transaction(lambda run: run("UPDATE t SET a = :a", {"a": 1}))

        sqls = [body["requests"][0]["stmt"]["sql"] for body in fake.bodies]
        self.assertEqual(sqls[0], "BEGIN IMMEDIATE")
        self.assertEqual(sqls[1], "UPDATE t SET a = ?")
        self.assertEqual(sqls[2], "COMMIT")
        self.assertEqual(fake.bodies[1]["baton"], "baton-1")
        self.assertEqual(fake.bodies[2]["baton"], "baton-1")

    def test_failing_transaction_rolls_back(self) -> None:
        fake = FakeTurso()
        self.use_fake(fake)

        def fail(run):
            run("UPDATE t SET a = 1")
            raise RuntimeError("regla de negocio")

        with self.assertRaises(RuntimeError):
            with_transaction(fail)

        self.assertEqual(fake.bodies[-1]["requests"][0]["stmt"]["sql"], "ROLLBACK")

    def test_integrity_errors_become_aTempo_errors(self) -> None:
        fake = FakeTurso(fail_sql=("INSERT", "UNIQUE constraint failed: session.id", "SQLITE_CONSTRAINT_UNIQUE"))
        self.use_fake(fake)

        with self.assertRaises(AtempoError) as raised:
            query("INSERT INTO session (id) VALUES (:id)", {"id": "x"})

        self.assertNotIsInstance(raised.exception, TursoError)

    def test_other_server_errors_are_persistence_errors(self) -> None:
        fake = FakeTurso(fail_sql=("SELECT", "no such table: teacher_sessions", "SQLITE_ERROR"))
        self.use_fake(fake)

        with self.assertRaises(PersistenceError):
            query("SELECT 1 FROM teacher_sessions")

    def test_missing_token_is_a_configuration_error(self) -> None:
        with patch.dict(os.environ, {"TURSO_AUTH_TOKEN": ""}):
            reset_pool()
            with self.assertRaises(ConfigurationError) as raised:
                query("SELECT 1")

        self.assertNotIn("test-token", str(raised.exception))

    def test_network_failures_are_persistence_errors_without_the_url(self) -> None:
        def unreachable(body):
            raise TursoError("Turso no responde")

        pool._remote = TursoClient(TURSO_URL, "test-token", send=unreachable)

        with self.assertRaises(PersistenceError) as raised:
            query("SELECT 1")

        self.assertNotIn(TURSO_URL, str(raised.exception))


if __name__ == "__main__":
    unittest.main()
