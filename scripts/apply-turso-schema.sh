#!/usr/bin/env sh
# Aplica sqlite/schema.sql sobre Turso por la API HTTP de pipeline. Es idempotente:
# si ya están todas las tablas del esquema, no vuelve a crearlas. Si hay algunas y no todas,
# sale con error en vez de dar la base por buena. Las tablas del panel (teacher_sessions y
# check_in_receipts) las crea data-access/sqlite al primer uso.
# SQLITE_DATABASE_URL (libsql:// o https://) y TURSO_AUTH_TOKEN llegan del entorno. No se imprimen.
set -eu

if [ -z "${SQLITE_DATABASE_URL:-}" ] || [ -z "${TURSO_AUTH_TOKEN:-}" ]; then
  echo "apply-turso-schema: faltan SQLITE_DATABASE_URL o TURSO_AUTH_TOKEN." >&2
  exit 1
fi

root=$(cd "$(dirname "$0")/.." && pwd)

TURSO_SCHEMA_FILE="$root/sqlite/schema.sql" python3 - <<'PY'
import json
import os
import re
import sys
import urllib.error
import urllib.request

base = os.environ["SQLITE_DATABASE_URL"].strip().rstrip("/")
if base.startswith("libsql://"):
    base = "https://" + base[len("libsql://"):]
if not base.startswith("https://"):
    # Solo se nombra la clave; el valor no sale.
    sys.exit("apply-turso-schema: SQLITE_DATABASE_URL debe empezar por libsql:// o https://.")
token = os.environ["TURSO_AUTH_TOKEN"]
url = base + "/v2/pipeline"


def fail(message):
    # Sin URL ni token en el mensaje.
    sys.exit(f"apply-turso-schema: {message}")


def send(requests, baton=None):
    """Envía una pipeline. Sin close el flujo queda abierto y devuelve su baton."""
    body = {"requests": requests}
    if baton is not None:
        body["baton"] = baton
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, OSError, ValueError):
        fail("Turso no respondió a la petición.")
    results = payload.get("results")
    if not isinstance(results, list):
        fail("Turso devolvió una respuesta no válida.")
    new_baton = payload.get("baton")
    return results, new_baton if isinstance(new_baton, str) else None


def rejection(results):
    # Hrana ejecuta todas las peticiones aunque una falle: hay que mirar cada resultado.
    for result in results:
        if result.get("type") == "error":
            return result.get("error", {}).get("message", "error de SQLite")
    return None


def query_rows(sql):
    results, _ = send([{"type": "execute", "stmt": {"sql": sql}}, {"type": "close"}])
    message = rejection(results)
    if message:
        fail(f"Turso rechazó una sentencia: {message}")
    rows = results[0]["response"]["result"]["rows"]
    return [[cell.get("value") for cell in row] for row in rows]


def present_tables():
    return {row[0] for row in query_rows("SELECT name FROM sqlite_schema WHERE type = 'table'")}


with open(os.environ["TURSO_SCHEMA_FILE"], encoding="utf-8") as schema:
    text = re.sub(r"--[^\n]*", "", schema.read())
statements = [part.strip() for part in text.split(";") if part.strip()]
expected = set(re.findall(r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)", text, re.IGNORECASE))
if not expected:
    fail("sqlite/schema.sql no define tablas.")

count_rows = query_rows(
    "SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name = 'session'"
)
if len(count_rows) != 1 or str(count_rows[0][0]) not in ("0", "1"):
    fail("recuento inesperado al mirar la tabla session; no se ha cambiado nada.")

present = present_tables()
if str(count_rows[0][0]) == "1":
    missing = sorted(expected - present)
    if missing:
        fail(
            "la tabla session existe pero faltan tablas del esquema: "
            + ", ".join(missing)
            + ". Revisa la base antes de volver a ejecutarlo."
        )
    print("apply-turso-schema: el esquema ya está aplicado; se omite sqlite/schema.sql.")
    sys.exit(0)

if expected & present:
    fail(
        "hay tablas del esquema sin la tabla session: "
        + ", ".join(sorted(expected & present))
        + ". Revisa la base antes de volver a ejecutarlo."
    )

# Todo el esquema va en una transacción dentro de un flujo que queda abierto.
results, baton = send(
    [{"type": "execute", "stmt": {"sql": "BEGIN"}}]
    + [{"type": "execute", "stmt": {"sql": sql}} for sql in statements]
)
if baton is None:
    fail("Turso no devolvió el flujo de la transacción; no se ha aplicado el esquema.")
message = rejection(results)
if message:
    # Lo que se ejecutó después del fallo también se deshace.
    send([{"type": "execute", "stmt": {"sql": "ROLLBACK"}}, {"type": "close"}], baton)
    fail(f"Turso rechazó una sentencia y no se ha aplicado el esquema: {message}")

results, _ = send([{"type": "execute", "stmt": {"sql": "COMMIT"}}, {"type": "close"}], baton)
message = rejection(results)
if message:
    fail(f"Turso no confirmó el esquema: {message}")

missing = sorted(expected - present_tables())
if missing:
    fail("tras aplicar el esquema faltan tablas: " + ", ".join(missing) + ".")
print(f"apply-turso-schema: aplicadas {len(statements)} sentencias de sqlite/schema.sql.")
PY
