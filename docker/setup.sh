#!/usr/bin/env bash
# Instala lo que el proyecto necesita, dentro del contenedor:
# APM y dependencias Node en volúmenes; api-sqlite usa su venv Docker.
# Se lanza con docker compose run --rm setup.

set -euo pipefail

cd /work

echo "APM: instalando lo que fijan apm.yml y apm.lock.yaml."
apm install

for folder in ui desktop docs/storybook sdk api-router api-postgresql api-rustfs blockend postgres; do
  echo "pnpm: instalando ${folder}."
  case "$folder" in
    desktop)
      node /work/scripts/start-atempo.mjs --prepare-dependencies desktop --full-install
      ;;
    docs/storybook)
      node /work/scripts/start-atempo.mjs --prepare-dependencies storybook --full-install
      ;;
    *)
      pnpm --dir "$folder" install --frozen-lockfile
      ;;
  esac
  if [[ "$folder" == sdk ]]; then
    echo "pnpm: compilando sdk."
    pnpm --dir sdk build
  fi
done

# Este venv vive en un volumen Linux y queda separado del entorno local de Windows/macOS.
python_venv=/work/api-sqlite/.venv
if [[ ! -x "${python_venv}/bin/python" ]]; then
  echo "Python: creando entorno virtual para api-sqlite."
  python3.13 -m venv "$python_venv"
fi
# atempo-errors y atempo-data-access-sqlite no están en PyPI: van en la misma orden que api-sqlite,
# editables, para que pip resuelva sus dependencias con las carpetas del repositorio.
echo "Python: instalando errors/python, data-access/sqlite y api-sqlite desde sus pyproject.toml."
"${python_venv}/bin/python" -m pip install --disable-pip-version-check --no-cache-dir \
  -e /work/errors/python -e /work/data-access/sqlite '/work/api-sqlite[dev]'


echo "Listo."
