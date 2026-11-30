from typing import Literal

ErrorKind = Literal[
    "VALIDATION",
    "NOT_FOUND",
    "CONFLICT",
    "CONFIGURATION",
    "PERSISTENCE",
]


class AtempoError(Exception):
    def __init__(
        self,
        message: str,
        *,
        kind: ErrorKind,
        id: str,
        entity: str | None = None,
        field: str | None = None,
    ) -> None:
        super().__init__(message)
        self.kind = kind
        self.id = id
        self.entity = entity
        self.field = field


class ValidationError(AtempoError):
    def __init__(
        self,
        message: str,
        *,
        id: str,
        entity: str | None = None,
        field: str | None = None,
    ) -> None:
        super().__init__(
            message,
            kind="VALIDATION",
            id=id,
            entity=entity,
            field=field,
        )


class NotFoundError(AtempoError):
    def __init__(
        self,
        message: str,
        *,
        id: str,
        entity: str | None = None,
        field: str | None = None,
    ) -> None:
        super().__init__(
            message,
            kind="NOT_FOUND",
            id=id,
            entity=entity,
            field=field,
        )


class ConflictError(AtempoError):
    def __init__(
        self,
        message: str,
        *,
        id: str,
        entity: str | None = None,
        field: str | None = None,
    ) -> None:
        super().__init__(
            message,
            kind="CONFLICT",
            id=id,
            entity=entity,
            field=field,
        )


class ConfigurationError(AtempoError):
    def __init__(
        self,
        message: str,
        *,
        id: str,
        entity: str | None = None,
        field: str | None = None,
    ) -> None:
        super().__init__(
            message,
            kind="CONFIGURATION",
            id=id,
            entity=entity,
            field=field,
        )


class PersistenceError(AtempoError):
    def __init__(
        self,
        message: str,
        *,
        id: str,
        entity: str | None = None,
        field: str | None = None,
    ) -> None:
        super().__init__(
            message,
            kind="PERSISTENCE",
            id=id,
            entity=entity,
            field=field,
        )


def label_parts(label: str) -> dict[str, str]:
    separator = label.find(".")
    if separator == -1:
        return {"entity": label}
    return {
        "entity": label[:separator],
        "field": label[separator + 1 :],
    }
