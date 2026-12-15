# Entorno de instalación de aTempo: Node, pnpm, git y APM con las mismas versiones para todo el equipo.
# Lo usan docker-compose.yml y .devcontainer/devcontainer.json.
# Tres etapas: base (instalar y comprobar), devcontainer (dejar en marcha el Dev Container, opcional)
# y desktop-gui (abrir Electron, opcional).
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

# Opcional: la etapa del Dev Container. El entrypoint necesita un comando y este lo deja en marcha.
# Va aparte para que los servicios de Compose sigan sin comando propio.
FROM base AS devcontainer

CMD ["sleep", "infinity"]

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
