from typing import Never

from atempo_errors import AtempoError
from sqlalchemy.exc import DBAPIError, IntegrityError

from data_access_sqlite.shared.errors import build_error
from data_access_sqlite.sqlite.turso import TursoError

# Códigos de Hrana para las restricciones de SQLite (UNIQUE, FOREIGN KEY, CHECK...).
TURSO_CONSTRAINT_PREFIX = "SQLITE_CONSTRAINT"


def _integrity_message(error: IntegrityError) -> str:
    orig = error.orig
    if orig is None:
        return str(error)
    return str(orig)


def _is_turso_integrity(error: TursoError) -> bool:
    return (error.code or "").startswith(TURSO_CONSTRAINT_PREFIX)


def error_from_sqlite(error: BaseException) -> AtempoError | None:
    if isinstance(error, TursoError):
        if not _is_turso_integrity(error):
            return None
        return _constraint_error(str(error), error.statement or "")
    if not isinstance(error, IntegrityError):
        return None
    return _constraint_error(_integrity_message(error), error.statement or "")


def _constraint_error(message: str, statement: str) -> AtempoError | None:
    if "UNIQUE constraint failed" in message:
        if "attendance" in message:
            return build_error("attendance", "taken")
        if "session" in message:
            return build_error("session", "taken")
        return build_error("sqlite", "taken")
    if "FOREIGN KEY constraint failed" in message:
        # La única clave foránea es attendance.session_id. Al borrar una sesión
        # significa que aún tiene asistencias; al escribir una asistencia, que
        # la sesión no existe. SQLite da el mismo mensaje: decide la sentencia.
        if statement.lstrip().upper().startswith("DELETE"):
            return build_error("session", "has_children")
        return build_error("session", "missing")
    return None


def rethrow_sqlite(error: BaseException) -> Never:
    """Traduce un error de SQLite a un error de aTempo.

    Un error de aTempo (una regla que falló dentro de la transacción) sale tal
    cual. Un UNIQUE o FOREIGN KEY sale con su error propio. Cualquier otro error
    que lanza SQLite ("database is locked", "no such table", un CHECK) es
    PersistenceError. El resto (un parámetro que falta en la SQL, por ejemplo)
    son fallos de programación y salen sin tocar.
    """
    if isinstance(error, AtempoError):
        raise error
    mapped = error_from_sqlite(error)
    if mapped is not None:
        raise mapped from error
    if isinstance(error, (DBAPIError, TursoError)):
        raise build_error("sqlite", "unmapped") from error
    raise error
