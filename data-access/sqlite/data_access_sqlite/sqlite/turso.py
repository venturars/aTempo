"""Cliente HTTP de Turso con la API de pipeline de Hrana.

Va por la biblioteca estándar: no necesita driver nativo, así que corre en la
VM ARM64 de producción. Una transacción usa un «baton» de Hrana: cada
petición del mismo flujo lo devuelve, y así BEGIN, las sentencias y COMMIT
caen en la misma conexión remota.
"""

import base64
import json
import re
import urllib.error
import urllib.request
from collections.abc import Callable, Mapping
from typing import Any

PIPELINE_PATH = "/v2/pipeline"
DEFAULT_TIMEOUT_SECONDS = 10.0
# libSQL no activa las claves foráneas por defecto y el pragma vale por conexión: cada flujo
# nuevo lo envía como primera sentencia, igual que la conexión local de pool.py.
FOREIGN_KEYS_PRAGMA = "PRAGMA foreign_keys=ON"

# :nombre fuera de otra palabra. Un «08:00» no cuenta: el nombre empieza por letra.
_NAMED_PARAMETER = re.compile(r"(?<![:\w]):([A-Za-z_][A-Za-z0-9_]*)")

Send = Callable[[dict[str, Any]], dict[str, Any]]


class TursoError(Exception):
    """Fallo al hablar con Turso o error de SQLite devuelto por el servidor.

    El mensaje no lleva la URL ni el token: solo lo que dice SQLite.
    """

    def __init__(
        self,
        message: str,
        code: str | None = None,
        statement: str | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.statement = statement


def is_turso_url(url: str) -> bool:
    """Una URL libsql:// o https:// apunta a Turso; el resto es SQLite local.

    http:// no cuenta: enviaría el token de Turso sin cifrar.
    """
    return url.startswith(("libsql://", "https://"))


def pipeline_url(base_url: str) -> str:
    """Convierte la URL de la base de Turso en la del endpoint de pipeline."""
    base = base_url.strip().rstrip("/")
    if base.startswith("libsql://"):
        base = "https://" + base[len("libsql://") :]
    return base + PIPELINE_PATH


def bind_named(sql: str, params: Mapping[str, Any]) -> tuple[str, list[dict[str, Any]]]:
    """Cambia :nombre por ? y devuelve los argumentos en ese mismo orden."""
    arguments: list[dict[str, Any]] = []

    def replace(match: re.Match[str]) -> str:
        name = match.group(1)
        if name not in params:
            raise KeyError(name)
        arguments.append(encode_value(params[name]))
        return "?"

    return _NAMED_PARAMETER.sub(replace, sql), arguments


def encode_value(value: Any) -> dict[str, Any]:
    """Valor de Python al tipo que espera Hrana."""
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "integer", "value": str(int(value))}
    if isinstance(value, int):
        return {"type": "integer", "value": str(value)}
    if isinstance(value, float):
        return {"type": "float", "value": value}
    if isinstance(value, bytes):
        return {"type": "blob", "base64": base64.b64encode(value).decode("ascii")}
    return {"type": "text", "value": str(value)}


def decode_value(cell: Mapping[str, Any]) -> Any:
    """Celda de Hrana al valor de Python."""
    kind = cell.get("type")
    if kind == "null":
        return None
    if kind == "integer":
        return int(cell["value"])
    if kind == "float":
        return float(cell["value"])
    if kind == "text":
        return str(cell["value"])
    if kind == "blob":
        return base64.b64decode(cell["base64"])
    raise TursoError("Turso devolvió un tipo de celda no reconocido")


def _http_send(url: str, token: str, timeout: float) -> Send:
    def send(body: dict[str, Any]) -> dict[str, Any]:
        request = urllib.request.Request(
            url,
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                decoded: Any = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            raise TursoError(f"Turso respondió {error.code}") from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise TursoError("Turso no responde") from None
        except ValueError:
            raise TursoError("Turso devolvió una respuesta no válida") from None
        if not isinstance(decoded, dict):
            raise TursoError("Turso devolvió una respuesta no válida")
        return decoded

    return send


class TursoClient:
    """Ejecuta sentencias SQL en una base de Turso por HTTP."""

    def __init__(
        self,
        base_url: str,
        auth_token: str,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        send: Send | None = None,
    ) -> None:
        # send permite sustituir el transporte en las pruebas.
        self._send = send or _http_send(pipeline_url(base_url), auth_token, timeout)

    def execute(
        self,
        sql: str,
        params: Mapping[str, Any] | None = None,
        baton: str | None = None,
        keep_open: bool = False,
    ) -> tuple[list[dict[str, Any]], int, str | None]:
        """Ejecuta una sentencia. Devuelve filas, filas afectadas y el baton nuevo.

        Con keep_open el flujo sigue abierto para la transacción en curso.
        """
        text, arguments = bind_named(sql, params or {})
        statement = {"sql": text, "args": arguments, "want_rows": True}
        requests: list[dict[str, Any]] = []
        # Un flujo nuevo activa las claves foráneas antes que la sentencia; dentro de una
        # transacción el baton ya lleva el pragma y no hace falta repetirlo.
        opens_stream = baton is None
        if opens_stream:
            requests.append(_pragma_request())
        requests.append({"type": "execute", "stmt": statement})
        if not keep_open:
            requests.append({"type": "close"})
        results, new_baton = self._pipeline(requests, baton, sql)
        result = _execute_result(results[1 if opens_stream else 0], sql)
        rows = [_row_to_dict(result, cells) for cells in result.get("rows", [])]
        cols = result.get("cols", [])
        affected = int(result.get("affected_row_count") or 0)
        return rows, (len(rows) if cols else affected), new_baton

    def finish(self, baton: str | None, sql: str) -> None:
        """Cierra la transacción con COMMIT o ROLLBACK y suelta el flujo."""
        self._pipeline(
            [{"type": "execute", "stmt": {"sql": sql}}, {"type": "close"}],
            baton,
            sql,
        )

    def _pipeline(
        self,
        requests: list[dict[str, Any]],
        baton: str | None,
        sql: str,
    ) -> tuple[list[dict[str, Any]], str | None]:
        body = self._send({"baton": baton, "requests": requests})
        results = body.get("results")
        if not isinstance(results, list) or not results:
            raise TursoError("Turso devolvió una respuesta no válida", statement=sql)
        for result in results:
            if isinstance(result, dict) and result.get("type") == "error":
                error = result.get("error", {})
                raise TursoError(
                    str(error.get("message", "error de SQLite")),
                    code=error.get("code"),
                    statement=sql,
                )
        new_baton = body.get("baton")
        return results, new_baton if isinstance(new_baton, str) else None


def _pragma_request() -> dict[str, Any]:
    return {"type": "execute", "stmt": {"sql": FOREIGN_KEYS_PRAGMA}}


def _execute_result(result: Any, sql: str) -> dict[str, Any]:
    if not isinstance(result, dict) or result.get("type") != "ok":
        raise TursoError("Turso devolvió una respuesta no válida", statement=sql)
    response = result.get("response", {})
    if response.get("type") != "execute":
        raise TursoError("Turso devolvió una respuesta no válida", statement=sql)
    return response.get("result", {})


def _row_to_dict(result: dict[str, Any], cells: list[Mapping[str, Any]]) -> dict[str, Any]:
    names = [column.get("name", "") for column in result.get("cols", [])]
    return {name: decode_value(cell) for name, cell in zip(names, cells, strict=True)}
