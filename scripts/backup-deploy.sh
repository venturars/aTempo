#!/usr/bin/env sh
# Copia de seguridad de producción de aTempo en backups/<fecha-hora>/ (ignorado por Git).
# Contenido:
#   - .env.production local, con permisos 600.
#   - Dump de Neon con pg_dump, desde un contenedor postgres:18-alpine y DATABASE_URL de .env.production.
#   - Bucket `justifications` de R2, sincronizado con amazon/aws-cli y las variables RUSTFS_* mapeadas a AWS_*.
#   - Turso: con la CLI `turso` se intenta el volcado de la base; sin ella, el aviso dice que no se ha volcado.
# Variables opcionales:
#   ATEMPO_ENV_FILE              Fichero de entorno (por defecto .env.production).
#   ATEMPO_BACKUP_STAMP          Nombre de la carpeta (por defecto fecha-hora). Reutilizarla sobrescribe esa copia.
#   ATEMPO_TURSO_DATABASE_NAME   Base de Turso para la CLI (por defecto, la primera etiqueta del host de SQLITE_DATABASE_URL).
# Nunca imprime valores de variables ni de credenciales: solo nombres de ficheros y estados.
# Sale con 1 si falla la copia de Neon, de R2 o de .env.production. Turso no detiene la copia.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
env_file="${ATEMPO_ENV_FILE:-$root/.env.production}"
backups="$root/backups"
stamp="${ATEMPO_BACKUP_STAMP:-$(date +%Y%m%d-%H%M%S)}"
dest="$backups/$stamp"
bucket="justifications"
tmp_dir=""

fail() {
  echo "backup-deploy: $1" >&2
  exit 1
}

say() {
  echo "backup-deploy: $1"
}

cleanup() {
  if [ -n "$tmp_dir" ]; then
    rm -rf "$tmp_dir"
  fi
}
trap cleanup EXIT

# Valor de una clave de .env.production. No se ejecuta el fichero como shell ni se imprime el valor.
# Si la clave aparece varias veces gana la última, como en Compose.
env_value() {
  value=$(sed -n "s/^$1=//p" "$env_file" | tail -n 1)
  case "$value" in
    \"*\") value=${value#\"}; value=${value%\"} ;;
    \'*\') value=${value#\'}; value=${value%\'} ;;
  esac
  printf '%s' "$value"
}

require_value() {
  if [ -z "$2" ]; then
    fail "falta la clave $1 en el fichero de entorno."
  fi
}

case "$stamp" in
  ''|.|..|*[!A-Za-z0-9._-]*) fail "ATEMPO_BACKUP_STAMP solo admite letras, números, punto, guion y guion bajo." ;;
esac

command -v docker >/dev/null 2>&1 || fail "falta el comando docker en este ordenador."

if [ ! -f "$env_file" ]; then
  fail "no existe el fichero de entorno indicado (copia .env.production.example y rellénalo fuera del repositorio)."
fi

# Antes de crear nada: las claves obligatorias deben estar, para no dejar una copia a medias.
require_value DATABASE_URL "$(env_value DATABASE_URL)"
require_value RUSTFS_ENDPOINT "$(env_value RUSTFS_ENDPOINT)"
require_value RUSTFS_ACCESS_KEY "$(env_value RUSTFS_ACCESS_KEY)"
require_value RUSTFS_SECRET_KEY "$(env_value RUSTFS_SECRET_KEY)"

umask 077
mkdir -p "$backups"
chmod 700 "$backups"
mkdir -p "$dest"
chmod 700 "$dest"
say "carpeta de la copia: backups/$stamp"

# 1. Entorno local. Se copia tal cual y queda solo para su dueño.
cp "$env_file" "$dest/.env.production"
chmod 600 "$dest/.env.production"
say ".env.production copiado con permisos 600."

tmp_dir=$(mktemp -d)
user_ids="$(id -u):$(id -g)"

# 2. Neon. El contenedor recibe solo DATABASE_URL, desde un fichero temporal que se borra al salir.
database_url=$(env_value DATABASE_URL)
require_value DATABASE_URL "$database_url"
printf 'DATABASE_URL=%s\n' "$database_url" > "$tmp_dir/neon.env"
database_url=""

say "volcando Neon con pg_dump (postgres:18-alpine)..."
docker run --rm \
  --env-file "$tmp_dir/neon.env" \
  --user "$user_ids" \
  -e HOME=/tmp \
  -v "$dest:/backup" \
  postgres:18-alpine \
  sh -c 'pg_dump --format=custom --no-owner --no-privileges --file=/backup/neon-atempo.dump "$DATABASE_URL"'
say "Neon volcado en neon-atempo.dump."

# 3. R2 (justificantes). RUSTFS_* se mapea a AWS_* para aws-cli.
rustfs_endpoint=$(env_value RUSTFS_ENDPOINT)
rustfs_port=$(env_value RUSTFS_PORT)
rustfs_use_ssl=$(env_value RUSTFS_USE_SSL)
rustfs_access=$(env_value RUSTFS_ACCESS_KEY)
rustfs_secret=$(env_value RUSTFS_SECRET_KEY)
require_value RUSTFS_ENDPOINT "$rustfs_endpoint"
require_value RUSTFS_ACCESS_KEY "$rustfs_access"
require_value RUSTFS_SECRET_KEY "$rustfs_secret"

case "$rustfs_use_ssl" in
  true|TRUE|1|yes) scheme=https ;;
  *) scheme=http ;;
esac
endpoint="$scheme://$rustfs_endpoint"
if [ -n "$rustfs_port" ]; then
  endpoint="$endpoint:$rustfs_port"
fi

printf 'AWS_ACCESS_KEY_ID=%s\nAWS_SECRET_ACCESS_KEY=%s\nAWS_DEFAULT_REGION=auto\n' \
  "$rustfs_access" "$rustfs_secret" > "$tmp_dir/aws.env"
rustfs_access=""
rustfs_secret=""

mkdir -p "$dest/r2-justifications"
say "sincronizando el bucket $bucket de R2 (amazon/aws-cli)..."
docker run --rm \
  --env-file "$tmp_dir/aws.env" \
  --user "$user_ids" \
  -e HOME=/tmp \
  -v "$dest:/backup" \
  amazon/aws-cli \
  s3 sync "s3://$bucket" /backup/r2-justifications --endpoint-url "$endpoint" --only-show-errors
say "bucket $bucket sincronizado en r2-justifications/."

# 4. Turso. Sin la CLI no hay volcado: se avisa y se sigue con el resto de la copia.
turso_state="NO VOLCADO"
sqlite_url=$(env_value SQLITE_DATABASE_URL)
if command -v turso >/dev/null 2>&1; then
  turso_db=${ATEMPO_TURSO_DATABASE_NAME:-}
  if [ -z "$turso_db" ] && [ -n "$sqlite_url" ]; then
    turso_host=${sqlite_url#*://}
    turso_host=${turso_host%%/*}
    turso_db=${turso_host%%.*}
  fi
  if [ -n "$turso_db" ] && turso db shell "$turso_db" .dump > "$dest/turso-atempo.sql" 2>/dev/null; then
    turso_state="volcado en turso-atempo.sql"
    say "Turso volcado en turso-atempo.sql."
  else
    rm -f "$dest/turso-atempo.sql"
    say "AVISO: la CLI de Turso no pudo volcar la base (db: ${turso_db:-sin nombre}). Turso NO se ha volcado: usa sus exportaciones o define ATEMPO_TURSO_DATABASE_NAME."
  fi
else
  say "AVISO: la CLI de Turso no está instalada. Turso NO se ha volcado en esta copia: usa sus exportaciones desde el panel de Turso."
fi

# 5. Registro de la copia: qué se ha guardado, sin valores.
cat > "$dest/LEEME.txt" <<EOF
Copia de seguridad de aTempo: $stamp
Contenido:
- .env.production: copia local del entorno de producción (permisos 600). Contiene secretos.
- neon-atempo.dump: volcado de Neon (formato custom de pg_dump).
- r2-justifications/: bucket justifications de R2.
- Turso: $turso_state.
EOF
chmod 600 "$dest/LEEME.txt"

say "copia completa en backups/$stamp. Guárdala fuera del ordenador: contiene secretos."
