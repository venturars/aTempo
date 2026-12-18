#!/usr/bin/env sh
# Aplica el esquema PostgreSQL sobre Neon. Es idempotente: 01_schema.sql solo corre
# si falta la tabla organization; 02, 03, 04 y 05 usan IF NOT EXISTS o un bloque guardado.
# DATABASE_URL llega del entorno. Este script nunca imprime su valor.
set -eu

if [ -z "${DATABASE_URL:-}" ]; then
  echo "apply-neon-schema: falta la variable DATABASE_URL." >&2
  exit 1
fi

root=$(cd "$(dirname "$0")/.." && pwd)
init="$root/postgres/init"

run_sql() {
  psql --no-psqlrc --set=ON_ERROR_STOP=1 --quiet --single-transaction \
    --dbname="$DATABASE_URL" --file="$1" >/dev/null
}

has_core=$(psql --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --no-align \
  --dbname="$DATABASE_URL" \
  --command="SELECT to_regclass('public.organization') IS NOT NULL" 2>/dev/null || echo "error")

if [ "$has_core" = "error" ]; then
  echo "apply-neon-schema: no se pudo consultar Neon." >&2
  exit 1
fi

if [ "$has_core" = "t" ]; then
  echo "apply-neon-schema: el núcleo ya existe; se omite 01_schema.sql."
else
  run_sql "$init/01_schema.sql"
  echo "apply-neon-schema: aplicado 01_schema.sql."
fi

for file in 02_unique_lower.sql 03_admin_directory_state.sql 04_admin_directory_records.sql 05_signup_attempts.sql; do
  run_sql "$init/$file"
  echo "apply-neon-schema: aplicado $file."
done
