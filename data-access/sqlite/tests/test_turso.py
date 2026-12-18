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
    """Guarda cada petición y responde según la primera palabra del SQL.

    Una petición de la pipeline responde en orden: execute con su resultado y close
    con su cierre. El flujo se cierra solo si la pipeline trae un close.
    """

    def __init__(self, answers=None, fail_sql=None):
        self.bodies = []
        self.answers = answers or {}
        self.fail_sql = fail_sql

    def __call__(self, body):
        self.bodies.append(body)
        results = []
        for request in body["requests"]:
            if request["type"] == "close":
                results.append(ok_close())
                continue
            sent = request["stmt"]["sql"]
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
            results.append(self.answers.get(sent.split()[0], ok_result()))
        closes = any(request["type"] == "close" for request in body["requests"])
        return {
            # Con close el servidor cierra el flujo y no devuelve baton.
            "baton": None if closes else (body.get("baton") or "baton-1"),
            "results": results,
        }


def statements_of(body):
    return [request["stmt"]["sql"] for request in body["requests"] if request["type"] == "execute"]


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

    def test_plain_http_is_not_recognised_as_turso(self) -> None:
        # Con http:// el token iría sin cifrar: la URL no se trata como Turso.
        self.assertFalse(is_turso_url("http://atempo-db.example.invalid"))
        self.assertFalse(is_turso_url("http://atempo-db.example.invalid/v2/pipeline"))

    def test_new_stream_enables_foreign_keys_first(self) -> None:
        fake = FakeTurso(answers={"SELECT": ok_result(cols=["n"], rows=[[{"type": "integer", "value": "1"}]])})
        client = TursoClient(TURSO_URL, "token", send=fake)

        rows, _, _ = client.execute("SELECT 1 AS n")

        self.assertEqual(rows, [{"n": 1}])
        self.assertEqual(statements_of(fake.bodies[0])[0], "PRAGMA foreign_keys=ON")
        self.assertEqual(statements_of(fake.bodies[0])[1], "SELECT 1 AS n")

    def test_stream_opened_by_begin_enables_foreign_keys_before_begin(self) -> None:
        fake = FakeTurso()
        client = TursoClient(TURSO_URL, "token", send=fake)

        _, _, baton = client.execute("BEGIN IMMEDIATE", None, None, keep_open=True)

        self.assertEqual(baton, "baton-1")
        self.assertEqual(
            statements_of(fake.bodies[0]),
            ["PRAGMA foreign_keys=ON", "BEGIN IMMEDIATE"],
        )

    def test_statements_on_an_open_stream_do_not_repeat_the_pragma(self) -> None:
        fake = FakeTurso()
        client = TursoClient(TURSO_URL, "token", send=fake)

        client.execute("UPDATE t SET a = 1", None, "baton-1", keep_open=True)

        self.assertEqual(statements_of(fake.bodies[0]), ["UPDATE t SET a = 1"])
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
        sent = fake.bodies[0]["requests"][1]["stmt"]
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
        self.assertEqual(statements_of(fake.bodies[0])[0], "PRAGMA foreign_keys=ON")
        self.assertTrue(statements_of(fake.bodies[0])[1].startswith("SELECT name"))

    def test_transaction_keeps_the_baton_and_commits(self) -> None:
        fake = FakeTurso()
        self.use_fake(fake)

        with_transaction(lambda run: run("UPDATE t SET a = :a", {"a": 1}))

        # El primer flujo activa las claves foráneas antes del BEGIN IMMEDIATE.
        self.assertEqual(
            statements_of(fake.bodies[0]), ["PRAGMA foreign_keys=ON", "BEGIN IMMEDIATE"]
        )
        self.assertEqual(statements_of(fake.bodies[1]), ["UPDATE t SET a = ?"])
        self.assertEqual(statements_of(fake.bodies[2]), ["COMMIT"])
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

        self.assertEqual(statements_of(fake.bodies[-1]), ["ROLLBACK"])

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
