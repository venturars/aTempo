"""Prepara el esquema operativo en la base indicada por SQLITE_DATABASE_URL."""

import sys
from argparse import ArgumentParser
from collections.abc import Iterator
from pathlib import Path
from sqlite3 import complete_statement

from atempo_errors import AtempoError

from data_access_sqlite.shared.errors import fail
from data_access_sqlite.sqlite.pool import SqliteQuery, with_transaction


class _DiskDatabaseRequired(Exception):
    pass


def _statements(script: str) -> Iterator[str]:
    start = 0
    for end, character in enumerate(script, start=1):
        if character == ";" and complete_statement(script[start:end]):
            yield script[start:end]
            start = end

    remaining = script[start:].strip()
    if remaining:
        yield remaining


def _require_disk_database(run: SqliteQuery) -> None:
    main = run("SELECT file FROM pragma_database_list WHERE name = 'main'")
    filename = main.rows[0]["file"]
    if not isinstance(filename, str) or not filename or not Path(filename).is_file():
        raise _DiskDatabaseRequired

    # Un VFS en memoria puede informar un nombre. En la conexión recién
    # abierta del CLI, la base en disco usa el journal por defecto o WAL.
    journal = run("PRAGMA main.journal_mode")
    if journal.rows[0]["journal_mode"] in ("memory", "off"):
        raise _DiskDatabaseRequired


def bootstrap_operational_schema(
    schema_path: Path, *, require_disk: bool = False
) -> None:
    script = schema_path.read_text(encoding="utf-8")

    def apply_schema(run: SqliteQuery) -> None:
        if require_disk:
            _require_disk_database(run)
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
        bootstrap_operational_schema(args.schema, require_disk=True)
    except _DiskDatabaseRequired:
        print(
            "SQLITE_DATABASE_URL debe apuntar a una base en disco "
            "para compartirla con Flask.",
            file=sys.stderr,
        )
        return 1
    except (OSError, UnicodeError):
        print("No se pudo leer el esquema operativo de SQLite.", file=sys.stderr)
        return 1
    except AtempoError as error:
        print(f"No se pudo preparar SQLite. Código {error.id}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
