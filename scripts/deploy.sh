#!/usr/bin/env sh
# Despliegue completo de aTempo desde este ordenador: las APIs en la VM y el Worker de la web en Cloudflare.
# Variables obligatorias:
#   ATEMPO_VM_HOST    Host SSH de la VM (IP o nombre DNS).
#   ATEMPO_SSH_KEY    Ruta a la clave privada SSH de la VM.
# Opcionales:
#   ATEMPO_VM_USER    Usuario SSH (por defecto ubuntu).
#   ATEMPO_VM_DIR     Carpeta absoluta del repositorio en la VM (por defecto /home/ubuntu/aTempo).
#   ATEMPO_COPY_ENV=1 Copia el .env.production local a la VM con scp antes de desplegar.
#   ATEMPO_ENV_FILE   Fichero local que se copia (por defecto .env.production).
#   ATEMPO_WEB_URL    URL pública del Worker para la comprobación. Si falta, se toma de la salida de wrangler.
# El origen HTTPS de la API no se pasa aquí: es el secreto ATEMPO_API_ORIGIN del Worker.
# Nunca imprime valores de variables ni de secretos.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

fail() {
  echo "deploy: $1" >&2
  exit 1
}

say() {
  echo "deploy: $1"
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "falta el comando $1 en este ordenador."
}

host=${ATEMPO_VM_HOST:-}
key=${ATEMPO_SSH_KEY:-}
user=${ATEMPO_VM_USER:-ubuntu}
vm_dir=${ATEMPO_VM_DIR:-/home/ubuntu/aTempo}
env_file="${ATEMPO_ENV_FILE:-$root/.env.production}"

[ -n "$host" ] || fail "define ATEMPO_VM_HOST con el host SSH de la VM."
[ -n "$key" ] || fail "define ATEMPO_SSH_KEY con la ruta de la clave SSH de la VM."
[ -f "$key" ] || fail "ATEMPO_SSH_KEY no apunta a un fichero."

case "$host" in
  ''|*[!A-Za-z0-9.-]*) fail "ATEMPO_VM_HOST solo admite letras, números, punto y guion." ;;
esac
case "$user" in
  ''|*[!A-Za-z0-9._-]*) fail "ATEMPO_VM_USER solo admite letras, números, punto, guion y guion bajo." ;;
esac
case "$vm_dir" in
  /*) ;;
  *) fail "ATEMPO_VM_DIR debe ser una ruta absoluta en la VM." ;;
esac
case "$vm_dir" in
  *[!A-Za-z0-9._/-]*) fail "ATEMPO_VM_DIR solo admite letras, números, punto, guion, guion bajo y barra." ;;
esac

require_command ssh
require_command node
require_command pnpm
require_command curl

# Ejecuta una orden en la VM. La clave SSH y el destino no se imprimen.
remote() {
  ssh -i "$key" -o BatchMode=yes "$user@$host" "$1"
}

copy_env=${ATEMPO_COPY_ENV:-0}
if [ "$copy_env" = "1" ]; then
  require_command scp
  [ -f "$env_file" ] || fail "no existe el fichero de entorno que se quiere copiar."
fi

say "preparando las dependencias de la web..."
node scripts/start-atempo.mjs --prepare-dependencies web
say "compilando la web..."
pnpm --dir web build

if [ "$copy_env" = "1" ]; then
  say "copiando el entorno de producción a la VM..."
  scp -i "$key" -o BatchMode=yes "$env_file" "$user@$host:$vm_dir/.env.production"
  remote "chmod 600 '$vm_dir/.env.production'"
fi

say "actualizando y levantando las APIs en la VM..."
remote "set -eu; cd '$vm_dir'; git pull --ff-only; sudo docker compose -f docker-compose.production.yml build neon-schema; sudo docker compose -f docker-compose.production.yml run --rm --no-deps neon-schema; sudo docker compose -f docker-compose.production.yml build; sudo docker compose -f docker-compose.production.yml up -d"
say "APIs desplegadas en la VM."

say "publicando el Worker atempo-web (sin --var: el origen es el secreto ATEMPO_API_ORIGIN)..."
wrangler_log=$(mktemp)
trap 'rm -f "$wrangler_log"' EXIT
if ! pnpm --dir web exec wrangler deploy --config deploy/wrangler.toml >"$wrangler_log" 2>&1; then
  cat "$wrangler_log" >&2
  fail "wrangler deploy falló."
fi
cat "$wrangler_log"

web_url=${ATEMPO_WEB_URL:-}
if [ -z "$web_url" ]; then
  web_url=$(grep -o 'https://[A-Za-z0-9.-]*workers\.dev' "$wrangler_log" | head -n 1 || true)
fi
web_url=${web_url%/}
[ -n "$web_url" ] || fail "no encuentro la URL del Worker; define ATEMPO_WEB_URL."

say "comprobando $web_url/api/health ..."
attempt=1
until curl -fsS --max-time 15 -o /dev/null "$web_url/api/health"; do
  if [ "$attempt" -ge 5 ]; then
    fail "/api/health no responde 200 a través del Worker. Revisa el secreto ATEMPO_API_ORIGIN y la VM."
  fi
  attempt=$((attempt + 1))
  sleep 5
done

say "despliegue completo. Web pública: $web_url"
