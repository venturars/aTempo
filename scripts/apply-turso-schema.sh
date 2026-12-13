#!/usr/bin/env sh
# Aplica sqlite/schema.sql sobre Turso por la API HTTP de pipeline. Es idempotente:
# si ya existe la tabla session, no vuelve a crearla. Las tablas del panel
# (teacher_sessions y check_in_receipts) las crea data-access/sqlite al primer uso.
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


def run(statements):
    requests = [{"type": "execute", "stmt": {"sql": sql}} for sql in statements]
    requests.append({"type": "close"})
    body = json.dumps({"requests": requests}).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, OSError, ValueError):
        # Sin URL ni token en el mensaje.
        sys.exit("apply-turso-schema: Turso no respondió a la petición.")
    results = payload.get("results", [])
    for result in results:
        if result.get("type") == "error":
            message = result.get("error", {}).get("message", "error de SQLite")
            sys.exit(f"apply-turso-schema: Turso rechazó una sentencia: {message}")
    return results


def first_row_value(results):
    rows = results[0]["response"]["result"]["rows"]
    return rows[0][0]["value"] if rows else None


exists = first_row_value(
    run(["SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name = 'session'"])
)
if str(exists) not in ("0", None):
    print("apply-turso-schema: la tabla session ya existe; se omite sqlite/schema.sql.")
    sys.exit(0)

with open(os.environ["TURSO_SCHEMA_FILE"], encoding="utf-8") as schema:
    text = re.sub(r"--[^\n]*", "", schema.read())
statements = [part.strip() for part in text.split(";") if part.strip()]
run(["BEGIN"] + statements + ["COMMIT"])
print(f"apply-turso-schema: aplicadas {len(statements)} sentencias de sqlite/schema.sql.")
PY
