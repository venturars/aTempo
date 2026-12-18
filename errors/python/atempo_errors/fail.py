from collections.abc import Callable, Mapping
from typing import NamedTuple, Never, NotRequired, TypedDict

from atempo_errors.errors import (
    AtempoError,
    ConflictError,
    ConfigurationError,
    ErrorKind,
    NotFoundError,
    PersistenceError,
    ValidationError,
    label_parts,
)


class ErrorReason(TypedDict):
    kind: ErrorKind
    message: Callable[[str], str]


class ErrorCatalog(TypedDict):
    reasons: Mapping[str, ErrorReason]
    messages: NotRequired[Mapping[str, str]]


class ErrorFactory(NamedTuple):
    build_error: Callable[[str, str], AtempoError]
    fail: Callable[..., Never]


ERROR_BY_KIND: dict[ErrorKind, type[AtempoError]] = {
    "VALIDATION": ValidationError,
    "NOT_FOUND": NotFoundError,
    "CONFLICT": ConflictError,
    "CONFIGURATION": ConfigurationError,
    "PERSISTENCE": PersistenceError,
}


def create_error_factory(catalog: ErrorCatalog) -> ErrorFactory:
    """Crea `build_error` y `fail` a partir del catálogo de un paquete.

    El catálogo trae `reasons` y, si quiere, `messages`.

    `build_error(label, reason)` devuelve el error con id `label.reason`.
    `fail(label, reason)` lo lanza. El mensaje sale de `messages[id]` si existe
    y, si no, de `reasons[reason]["message"](label)`.
    """
    reasons = catalog["reasons"]
    overrides = catalog.get("messages", {})

    def build_error(label: str, reason: str) -> AtempoError:
        error_id = f"{label}.{reason}"
        spec = reasons[reason]
        message = overrides.get(error_id, spec["message"](label))
        error_class = ERROR_BY_KIND[spec["kind"]]
        parts = label_parts(label)
        return error_class(
            message,
            id=error_id,
            entity=parts.get("entity"),
            field=parts.get("field"),
        )

    def fail(
        label: str,
        reason: str,
        *,
        cause: BaseException | None = None,
    ) -> Never:
        error = build_error(label, reason)
        if cause is not None:
            raise error from cause
        raise error

    return ErrorFactory(build_error=build_error, fail=fail)
