#!/usr/bin/env sh
# Comprueba GET /health de las cuatro APIs de producción contra docker-compose.production.yml.
# Las APIs no publican puerto: el sondeo entra en cada contenedor con `docker compose exec`,
# igual que el healthcheck del Compose. Opcionalmente sondea también la URL pública por HTTPS.
#
# Variables (todas opcionales salvo que se indique):
#   ATEMPO_COMPOSE_FILE   Compose de producción (por defecto docker-compose.production.yml).
#   ATEMPO_ENV_FILE      Fichero de variables que Compose necesita (por defecto .env.production).
#   SMOKE_ATTEMPTS       Intentos por API (por defecto 5).
#   SMOKE_DELAY          Segundos entre intentos (por defecto 3).
#   SMOKE_PUBLIC_URL     Si se fija, también se pide esta URL (p. ej. https://HOST/health).
#
# Nunca imprime valores de variables ni cabeceras: solo el nombre del servicio y el resultado.
# Sale con 0 si las cuatro APIs responden 200 y con 1 en cualquier otro caso.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
compose_file="${ATEMPO_COMPOSE_FILE:-$root/docker-compose.production.yml}"
env_file="${ATEMPO_ENV_FILE:-$root/.env.production}"
attempts="${SMOKE_ATTEMPTS:-5}"
delay="${SMOKE_DELAY:-3}"

case "$attempts" in
  ''|*[!0-9]*) echo "smoke-deploy: SMOKE_ATTEMPTS debe ser un entero positivo." >&2; exit 1 ;;
esac
case "$delay" in
  ''|*[!0-9]*) echo "smoke-deploy: SMOKE_DELAY debe ser un entero de segundos." >&2; exit 1 ;;
esac

if ! command -v docker >/dev/null 2>&1; then
  echo "smoke-deploy: falta el comando docker en este ordenador." >&2
  exit 1
fi

if [ ! -f "$compose_file" ]; then
  echo "smoke-deploy: no existe el Compose de producción indicado." >&2
  exit 1
fi

if [ ! -f "$env_file" ]; then
  echo "smoke-deploy: no existe el fichero de entorno indicado (copia .env.production.example y rellénalo fuera del repositorio)." >&2
  exit 1
fi

# Servicio y puerto interno de cada API que queda en producción (RNF-04).
services="api-router:3000 api-postgresql:3001 api-sqlite:3002 api-rustfs:3003"

compose() {
  docker compose --env-file "$env_file" -f "$compose_file" "$@"
}

# Un intento: curl dentro del contenedor, sin cabeceras ni cuerpo en la salida.
probe_service() {
  compose exec -T "$1" curl -fsS -o /dev/null "http://127.0.0.1:$2/health" >/dev/null 2>&1
}

# Varios intentos con pausa: el arranque de Neon, Turso o R2 puede tardar.
check_service() {
  name=$1
  port=$2
  attempt=1
  while [ "$attempt" -le "$attempts" ]; do
    if probe_service "$name" "$port"; then
      echo "smoke-deploy: $name /health 200"
      return 0
    fi
    if [ "$attempt" -lt "$attempts" ]; then
      sleep "$delay"
    fi
    attempt=$((attempt + 1))
  done
  echo "smoke-deploy: $name /health no responde 200 tras $attempts intentos." >&2
  return 1
}

failed=0
for entry in $services; do
  name=${entry%%:*}
  port=${entry##*:}
  check_service "$name" "$port" || failed=$((failed + 1))
done

if [ -n "${SMOKE_PUBLIC_URL:-}" ]; then
  if curl -fsS -o /dev/null --max-time 15 "$SMOKE_PUBLIC_URL" >/dev/null 2>&1; then
    echo "smoke-deploy: URL pública /health 200"
  else
    echo "smoke-deploy: la URL pública no responde 200." >&2
    failed=$((failed + 1))
  fi
fi

if [ "$failed" -gt 0 ]; then
  echo "smoke-deploy: $failed comprobación(es) fallida(s)." >&2
  exit 1
fi
echo "smoke-deploy: las cuatro APIs responden /health."
