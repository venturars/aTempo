"""Prepara el esquema operativo en la base indicada por SQLITE_DATABASE_URL."""

import sys
from argparse import ArgumentParser
from collections.abc import Iterator
from pathlib import Path
from sqlite3 import complete_statement

from atempo_errors import AtempoError

from data_access_sqlite.shared.errors import fail
from data_access_sqlite.sqlite.pool import (
    SqliteQuery,
    is_memory_url,
    read_configured_sqlite_url,
    with_transaction,
)


def _statements(script: str) -> Iterator[str]:
    start = 0
    for end, character in enumerate(script, start=1):
        if character == ";" and complete_statement(script[start:end]):
            yield script[start:end]
            start = end

    remaining = script[start:].strip()
    if remaining:
        yield remaining


def bootstrap_operational_schema(schema_path: Path) -> None:
    script = schema_path.read_text(encoding="utf-8")

    def apply_schema(run: SqliteQuery) -> None:
        for statement in _statements(script):
            run(statement)

        tables = run(
            "SELECT name FROM main.sqlite_schema WHERE type = 'table' "
            "AND name IN ('session', 'attendance')"
        )
        if len(tables.rows) != 2:
            fail("sqlite", "not_created")

    with_transaction(apply_schema)


def main() -> int:
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("schema", type=Path, help="ruta de sqlite/schema.sql")
    args = parser.parse_args()

    try:
        if is_memory_url(read_configured_sqlite_url()):
            print(
                "SQLITE_DATABASE_URL debe apuntar a una base en disco "
                "para compartirla con Flask.",
                file=sys.stderr,
            )
            return 1
        bootstrap_operational_schema(args.schema)
    except (OSError, UnicodeError):
        print("No se pudo leer el esquema operativo de SQLite.", file=sys.stderr)
        return 1
    except AtempoError as error:
        print(f"No se pudo preparar SQLite. Código {error.id}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
