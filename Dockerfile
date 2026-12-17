# Entorno de instalación de aTempo: Node, pnpm, git y APM con las mismas versiones para todo el equipo.
# Lo usan docker-compose.yml y .devcontainer/devcontainer.json.
# Etapas de desarrollo: base (instalar y comprobar), devcontainer (dejar en marcha el Dev Container, opcional)
# y desktop-gui (abrir Electron, opcional).
# Etapas de producción (node-*, api-*-runtime, python-*): imágenes de las APIs para docker-compose.production.yml.
# La última etapa de este archivo sigue siendo desktop-gui: sin --target, docker build construye la app de escritorio.
# Debian 13 (trixie): el binario de APM necesita glibc 2.38 o superior, y Debian 12 trae la 2.36.
FROM node:24.22.3-trixie AS base

# Electron 44 trae Node 24. pnpm sale de packageManager en desktop/, docs/storybook/, api-router/, blockend/ y postgres/.
ARG PNPM_VERSION=10.33.0
ARG APM_VERSION=0.39.2
# Checksums de apm-linux-*.tar.gz en la release de APM. Cambian con APM_VERSION.
ARG APM_SHA256_ARM64=98ad08992e958653480fec2eccb813b56b6282b218b424a63ec9a4b355f9c3f2
ARG APM_SHA256_X86_64=52987cfb93bfccaedb41079572899eb56937c3526e61b8cc4e6c475e5c1114a0
# Snapshot Debian de Python (base) y de las librerías de desktop-gui. Cambia la fecha y todas las versiones fijadas juntas.
ARG DEBIAN_SNAPSHOT=20261116T000000Z
# Lo pone Docker al construir: arm64 en Apple Silicon, amd64 en la mayoría de PCs.
ARG TARGETARCH

RUN npm install --global "pnpm@${PNPM_VERSION}"

# Python de Debian solo prepara el venv; las dependencias de la API van dentro de su volumen.
USER root
# apt-snapshot-install instala desde el snapshot, con la fecha escrita al construir. apt comprueba
# la caducidad de los Release; el script la desactiva solo en su apt-get update (docs/ARCHITECTURE.md).
RUN test -n "$DEBIAN_SNAPSHOT" \
  && printf '%s\n' \
    '#!/bin/sh' \
    'set -eu' \
    "apt-get -o Acquire::Check-Valid-Until=false update --snapshot $DEBIAN_SNAPSHOT" \
    "apt-get install -y --no-install-recommends --snapshot $DEBIAN_SNAPSHOT \"\$@\"" \
    'rm -rf /var/lib/apt/lists/*' \
    > /usr/local/bin/apt-snapshot-install \
  && chmod 755 /usr/local/bin/apt-snapshot-install \
  && apt-snapshot-install \
    python3.13=3.13.5-2+deb13u5 \
    python3.13-venv=3.13.5-2+deb13u5 \
  && ln -s /usr/bin/python3.13 /usr/local/bin/python3

# APM usa su Python integrado; Python del sistema ejecuta el servicio Flask.
RUN case "$TARGETARCH" in \
    arm64) arch=arm64; sha256=$APM_SHA256_ARM64 ;; \
    amd64) arch=x86_64; sha256=$APM_SHA256_X86_64 ;; \
    *) echo "Arquitectura sin binario de APM: $TARGETARCH" >&2; exit 1 ;; \
  esac \
  && curl -fsSL -o /tmp/apm.tar.gz "https://github.com/microsoft/apm/releases/download/v${APM_VERSION}/apm-linux-${arch}.tar.gz" \
  && echo "${sha256}  /tmp/apm.tar.gz" | sha256sum -c - \
  && mkdir -p /opt/apm \
  && tar -xzf /tmp/apm.tar.gz -C /opt/apm --strip-components=1 \
  && rm /tmp/apm.tar.gz \
  && ln -s /opt/apm/apm /usr/local/bin/apm

# El repositorio llega montado desde otro ordenador: git no tiene que quejarse del dueño.
RUN git config --system --add safe.directory '*'

# Los node_modules de Linux viven en volúmenes, nunca en la carpeta del proyecto.
# docker/dependency-folders.txt es la lista de esas carpetas. Aquí se crean y el entrypoint la vuelve a leer.
# Compose crea esos volúmenes vacíos y de root: el entrypoint los deja de node en cada arranque.
# /var/lib/atempo guarda datos, no dependencias: por eso no está en la lista.
COPY docker/entrypoint.sh /usr/local/bin/atempo-entrypoint
COPY docker/dependency-folders.txt /usr/local/share/atempo/dependency-folders.txt
RUN xargs mkdir -p /var/lib/atempo < /usr/local/share/atempo/dependency-folders.txt \
  && chown -R node:node /work /var/lib/atempo /pnpm-store \
  && chmod 755 /usr/local/bin/atempo-entrypoint

ENTRYPOINT ["atempo-entrypoint"]
# Root solo para el entrypoint. El comando del servicio corre como node.
USER root
ENV CI=true \
  npm_config_store_dir=/pnpm-store
WORKDIR /work

# Producción. Las etapas no heredan de base: base trae APM, el entrypoint de desarrollo y root.
# Cada API tiene su etapa build (instala, compila y poda a dependencias de producción) y su etapa runtime,
# que copia solo lo que corre, sin fuentes, sin pnpm ni compiladores, y arranca como node.
# Las versiones de Node, pnpm, Python y gunicorn son las mismas que en desarrollo, salvo gunicorn, fijado aquí.
FROM node:24.22.3-trixie AS node-base
ARG PNPM_VERSION=10.33.0
RUN npm install --global "pnpm@${PNPM_VERSION}"
ENV CI=true \
  npm_config_store_dir=/pnpm-store
WORKDIR /srv/atempo

# Build de Node: las librerías enlazadas primero, después sdk y las APIs. --ignore-scripts evita los prepare:
# cada librería se compila aquí en su orden, en vez de dentro de otro install.
FROM node-base AS node-build
COPY errors/node/ /srv/atempo/errors/node/
RUN --mount=type=cache,target=/pnpm-store \
  pnpm --dir errors/node install --frozen-lockfile --ignore-scripts \
  && pnpm --dir errors/node build
COPY data-access/postgres/ /srv/atempo/data-access/postgres/
COPY data-access/rustfs/ /srv/atempo/data-access/rustfs/
RUN --mount=type=cache,target=/pnpm-store \
  pnpm --dir data-access/postgres install --frozen-lockfile --ignore-scripts \
  && pnpm --dir data-access/postgres build \
  && pnpm --dir data-access/rustfs install --frozen-lockfile --ignore-scripts \
  && pnpm --dir data-access/rustfs build
COPY sdk/ /srv/atempo/sdk/
RUN --mount=type=cache,target=/pnpm-store \
  pnpm --dir sdk install --frozen-lockfile --ignore-scripts \
  && pnpm --dir sdk build
COPY api-router/ /srv/atempo/api-router/
# pnpm copia los file: sin lo que ignora git (dist/). El enlace a sdk se rehace a mano: apunta a la sdk compilada.
RUN --mount=type=cache,target=/pnpm-store \
  pnpm --dir api-router install --frozen-lockfile --ignore-scripts \
  && rm -rf api-router/node_modules/atempo-sdk api-router/node_modules/.pnpm/atempo-sdk@* \
  && ln -s ../../sdk api-router/node_modules/atempo-sdk \
  && pnpm --dir api-router build
COPY api-postgresql/ /srv/atempo/api-postgresql/
RUN --mount=type=cache,target=/pnpm-store \
  pnpm --dir api-postgresql install --frozen-lockfile --ignore-scripts \
  && pnpm --dir api-postgresql build
COPY api-rustfs/ /srv/atempo/api-rustfs/
RUN --mount=type=cache,target=/pnpm-store \
  pnpm --dir api-rustfs install --frozen-lockfile --ignore-scripts \
  && pnpm --dir api-rustfs build
# Poda: sin devDependencies. Las carpetas que enlazan (link: y file:) quedan con sus dist y node_modules de producción.
RUN --mount=type=cache,target=/pnpm-store \
  pnpm --dir errors/node install --frozen-lockfile --ignore-scripts --prod \
  && pnpm --dir data-access/postgres install --frozen-lockfile --ignore-scripts --prod \
  && pnpm --dir data-access/rustfs install --frozen-lockfile --ignore-scripts --prod \
  && pnpm --dir sdk install --frozen-lockfile --ignore-scripts --prod \
  && pnpm --dir api-router install --frozen-lockfile --ignore-scripts --prod \
  && rm -rf api-router/node_modules/atempo-sdk api-router/node_modules/.pnpm/atempo-sdk@* \
  && ln -s ../../sdk api-router/node_modules/atempo-sdk \
  && pnpm --dir api-postgresql install --frozen-lockfile --ignore-scripts --prod \
  && pnpm --dir api-rustfs install --frozen-lockfile --ignore-scripts --prod

# Runtime de api-router: solo dist, package.json y node_modules de producción de sdk y de la API.
# La ruta relativa node_modules/atempo-sdk -> ../../sdk exige el mismo diseño de carpetas que en build.
FROM node:24.22.3-trixie AS api-router-runtime
ENV NODE_ENV=production
COPY --from=node-build /srv/atempo/sdk/package.json /srv/atempo/sdk/package.json
COPY --from=node-build /srv/atempo/sdk/dist /srv/atempo/sdk/dist
COPY --from=node-build /srv/atempo/sdk/node_modules /srv/atempo/sdk/node_modules
COPY --from=node-build /srv/atempo/api-router/package.json /srv/atempo/api-router/package.json
COPY --from=node-build /srv/atempo/api-router/dist /srv/atempo/api-router/dist
COPY --from=node-build /srv/atempo/api-router/node_modules /srv/atempo/api-router/node_modules
WORKDIR /srv/atempo/api-router
USER node
CMD ["node", "dist/main.js"]

# Runtime de api-postgresql: enlaza data-access/postgres y errors/node como api-router enlaza sdk.
FROM node:24.22.3-trixie AS api-postgresql-runtime
ENV NODE_ENV=production
COPY --from=node-build /srv/atempo/errors/node/package.json /srv/atempo/errors/node/package.json
COPY --from=node-build /srv/atempo/errors/node/dist /srv/atempo/errors/node/dist
COPY --from=node-build /srv/atempo/errors/node/node_modules /srv/atempo/errors/node/node_modules
COPY --from=node-build /srv/atempo/data-access/postgres/package.json /srv/atempo/data-access/postgres/package.json
COPY --from=node-build /srv/atempo/data-access/postgres/dist /srv/atempo/data-access/postgres/dist
COPY --from=node-build /srv/atempo/data-access/postgres/node_modules /srv/atempo/data-access/postgres/node_modules
COPY --from=node-build /srv/atempo/api-postgresql/package.json /srv/atempo/api-postgresql/package.json
COPY --from=node-build /srv/atempo/api-postgresql/dist /srv/atempo/api-postgresql/dist
COPY --from=node-build /srv/atempo/api-postgresql/node_modules /srv/atempo/api-postgresql/node_modules
WORKDIR /srv/atempo/api-postgresql
USER node
CMD ["node", "dist/main.js"]

# Runtime de api-rustfs: enlaza data-access/rustfs y errors/node.
FROM node:24.22.3-trixie AS api-rustfs-runtime
ENV NODE_ENV=production
COPY --from=node-build /srv/atempo/errors/node/package.json /srv/atempo/errors/node/package.json
COPY --from=node-build /srv/atempo/errors/node/dist /srv/atempo/errors/node/dist
COPY --from=node-build /srv/atempo/errors/node/node_modules /srv/atempo/errors/node/node_modules
COPY --from=node-build /srv/atempo/data-access/rustfs/package.json /srv/atempo/data-access/rustfs/package.json
COPY --from=node-build /srv/atempo/data-access/rustfs/dist /srv/atempo/data-access/rustfs/dist
COPY --from=node-build /srv/atempo/data-access/rustfs/node_modules /srv/atempo/data-access/rustfs/node_modules
COPY --from=node-build /srv/atempo/api-rustfs/package.json /srv/atempo/api-rustfs/package.json
COPY --from=node-build /srv/atempo/api-rustfs/dist /srv/atempo/api-rustfs/dist
COPY --from=node-build /srv/atempo/api-rustfs/node_modules /srv/atempo/api-rustfs/node_modules
WORKDIR /srv/atempo/api-rustfs
USER node
CMD ["node", "dist/main.js"]

# Python de Debian en su snapshot, igual que en base. Esta imagen es el runtime de api-sqlite.
FROM node:24.22.3-trixie AS python-base
ARG DEBIAN_SNAPSHOT=20261116T000000Z
RUN printf '%s\n' \
    '#!/bin/sh' \
    'set -eu' \
    "apt-get -o Acquire::Check-Valid-Until=false update --snapshot $DEBIAN_SNAPSHOT" \
    "apt-get install -y --no-install-recommends --snapshot $DEBIAN_SNAPSHOT \"\$@\"" \
    'rm -rf /var/lib/apt/lists/*' \
    > /usr/local/bin/apt-snapshot-install \
  && chmod 755 /usr/local/bin/apt-snapshot-install \
  && apt-snapshot-install \
    python3.13=3.13.5-2+deb13u5 \
    python3.13-venv=3.13.5-2+deb13u5 \
  && ln -s /usr/bin/python3.13 /usr/local/bin/python3

# Build de api-sqlite: un venv en /opt/venv con las tres piezas Python y gunicorn, instaladas no editables.
# El venv apunta a /usr/bin/python3.13, la misma ruta que en python-base.
FROM python-base AS python-build
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
  PIP_NO_CACHE_DIR=1
COPY errors/python/ /srv/atempo/errors/python/
COPY data-access/sqlite/ /srv/atempo/data-access/sqlite/
COPY api-sqlite/ /srv/atempo/api-sqlite/
RUN python3.13 -m venv /opt/venv \
  && /opt/venv/bin/pip install /srv/atempo/errors/python /srv/atempo/data-access/sqlite /srv/atempo/api-sqlite "gunicorn==23.0.0"

# Runtime de api-sqlite: el venv y el directorio de la base, propiedad de node. Sin fuentes del repositorio.
FROM python-base AS api-sqlite-runtime
ENV PATH=/opt/venv/bin:$PATH \
  PYTHONUNBUFFERED=1 \
  PORT=3002
COPY --from=python-build /opt/venv /opt/venv
RUN mkdir -p /var/lib/atempo && chown node:node /var/lib/atempo
WORKDIR /var/lib/atempo
USER node
# Un solo worker: SQLite admite un escritor a la vez.
CMD ["gunicorn", "--bind", "0.0.0.0:3002", "--workers", "1", "api_sqlite.app:create_app()"]
# Opcional: la etapa del Dev Container. El entrypoint necesita un comando y este lo deja en marcha.
# Va aparte para que los servicios de Compose sigan sin comando propio.
FROM base AS devcontainer

CMD ["sleep", "infinity"]

# One-off production migration with the same PostgreSQL client as development.
FROM postgres:17.12-trixie AS neon-schema
WORKDIR /workspace
COPY scripts/apply-neon-schema.sh /workspace/scripts/apply-neon-schema.sh
COPY postgres/init/ /workspace/postgres/init/
ENTRYPOINT ["sh", "/workspace/scripts/apply-neon-schema.sh"]

# Opcional: las librerías de escritorio que Chromium necesita para abrir la ventana de Electron.
# Solo las usa el servicio desktop-gui. Nombres de Debian 13: varias acaban en t64.
# Con estas cuatro, apt instala el resto como dependencias (atk, cups, drm, las de X11…).
FROM base AS desktop-gui

# Los paquetes salen del snapshot de la etapa base.

USER root
RUN apt-snapshot-install \
    libgtk-3-0t64=3.24.49-3 \
    libnss3=2:3.110-1+deb13u5 \
    libasound2t64=1.2.14-1+deb13u1 \
    libgbm1=25.0.7-2+deb13u1

