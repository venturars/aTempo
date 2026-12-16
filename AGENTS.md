# AGENTS.md — Manual de trabajo para agentes de IA

Vamos a desarrollar una app para registrar la asistencia (aTempo) de los alumnos de una clase. Sigue la [constitución](docs/CONSTITUTION.md). Este proyecto se trabaja con spec-driven development (SDD).

Antes de construir una pantalla, lanza `docker compose run --rm storybook pnpm guide` desde la raíz y lee [docs/guia](docs/guia/README.md).

Las dependencias de `desktop/`, `docs/storybook/`, `sdk/`, `ui/`, `api-router/`, `api-postgresql/`, `api-rustfs/`, `blockend/` y `postgres/` se instalan en volúmenes Docker; `api-sqlite/` usa un entorno virtual Linux en su propio volumen. Ejecuta pnpm con `docker compose run --rm desktop …`, `storybook …`, `sdk …`, `ui …`, `api-router …`, `api-postgresql …`, `api-rustfs …` o `blockend …`, como explica el [README](README.md#instalación). Ejecuta los tests Python de `api-sqlite/` con el entorno virtual de ese servicio Compose. `errors/python/` y `data-access/sqlite/` se instalan y prueban en el ordenador con uv (`uv sync --locked` y `uv run python -m unittest discover -s tests -v`). `errors/node/`, `data-access/postgres/` y `data-access/rustfs/` se instalan y prueban en el ordenador; `pnpm install` en `data-access/postgres/` y en `data-access/rustfs/` compila `errors/node/`. El servicio `api-postgresql` instala además `errors/node/` y `data-access/postgres/` en sus propios volúmenes, porque los enlaza; `api-rustfs` hace lo mismo con `errors/node/` y `data-access/rustfs/`. El entorno virtual de `api-sqlite` instala además `errors/python/` y `data-access/sqlite/` como editables, y el servicio monta sus carpetas. La ventana de Electron y `pnpm run test:visual` van en el ordenador. `docker compose up api-router api-postgresql api-sqlite api-rustfs` sirve las APIs en los puertos 3000–3003 e inicia PostgreSQL, RustFS y `create-bucket` como dependencias; `create-bucket` no va en un perfil. Compose también orquesta PostgreSQL operativo, SQLite operativo y blockend mediante perfiles opcionales descritos en el README. Los datos de desarrollo persisten en sus volúmenes y la SQLite del servicio está separada de la base de Electron. `docker compose up desktop-gui` abre Electron desde Docker, pero es opcional y experimental.
## Guía visual

Storybook, en `docs/storybook`, es la fuente de verdad. El markdown de [docs/guia](docs/guia/README.md) sale de esa fuente y no se versiona. Los agentes leen el markdown.

Si cambias cualquier cosa de `docs/storybook` (historias, reglas o vista previa) o de `ui/src/styles` (tokens, temas y reglas de los controles), es obligatorio volver a lanzar el generador:

```sh
docker compose run --rm storybook pnpm guide
```

`docker compose run --rm storybook pnpm guide:check` tiene que salir bien antes de dar el cambio por terminado. No edites `docs/guia/` a mano.

La historia de un componente de `atempo-ui` declara `component` en su `meta` y exporta una historia por ejemplo, con `name` en español y `args`. La guía la escribe como uso en JSX, con la tabla de props debajo. Las demás historias salen como HTML. [docs/storybook/README.md](docs/storybook/README.md#historias-de-componente) tiene un ejemplo.

## 1. Principios Generales del Sistema

- **Fidelidad al SDD:** Ningún agente puede proponer cambios arquitectónicos, de stack o de base de datos que contradigan el SDD activo sin aprobación previa.
- **Modularidad:** Cada agente tiene un alcance (scope) delimitado. No deben invadir las responsabilidades de otros agentes.
- **Trazabilidad:** Toda acción, código generado o decisión debe estar vinculada a un requisito o sección específica del SDD.

---

## 2. Cómo implementar una spec

Para implementar una spec se sigue este orden. Cada paso espera a que el anterior esté hecho.

1. Localiza la issue y entiende la tarea que hay que resolver.
2. Lee la [constitución](docs/CONSTITUTION.md).
3. Investiga cómo se debe resolver la tarea.
4. Sube a la issue los artefactos `spec.md`, `plan.md` y `tasks.md`.
5. Desarrolla la tarea.
6. Prueba lo desarrollado.
7. Commitea los cambios en GitHub.

## 👥 2. Catálogo y Definición de Agentes

Todavía no hay sub-agentes

## 3. Reglas de comportamiento

El humano solo lee la issue y la pull request.

- Toda pregunta, y todo plan que necesite ayuda humana, se debe reflejar en la issue al momento de crearla.
- Si no ha sido posible dejarlo ahí y quedan definiciones o dudas, se escriben en un `questions.md`. Ese archivo se sube como artefacto a la issue.
- El humano responde el `questions.md` antes de la implementación. Si no hay respuesta, no se implementa.

## 4. Cómo se escribe el código

Cada herramienta se usa como dice su documentación original. No se inventa un estilo propio ni se copia el de otro proyecto.

El código tiene que poder leerlo un junior sin experiencia: nombres que dicen qué hacen, una cosa por función y un flujo que se sigue sin adivinar.

<!-- delivery-workflow:context7 -->
## Context7

Antes de escribir código o configuración con estas librerías, consulta su documentación actual con Context7 (use context7) y respeta la versión que usa el proyecto.

- @atempo/data-access-postgres
- @atempo/data-access-rustfs
- @atempo/errors
- @aws-sdk/client-s3
- @cloudflare/workers-types
- @electron-toolkit/eslint-config-prettier
- @electron-toolkit/eslint-config-ts
- @electron-toolkit/preload
- @electron-toolkit/tsconfig
- @electron-toolkit/utils
- @eslint/js
- @neon/config
- @neon/env
- @nestjs/cli
- @nestjs/common
- @nestjs/core
- @nestjs/platform-express
- @nestjs/schematics
- @nestjs/swagger
- @nestjs/testing
- @nomicfoundation/hardhat-toolbox
- @openzeppelin/contracts
- @playwright/test
- @storybook/addon-docs
- @storybook/addon-themes
- @storybook/react-vite
- @tailwindcss/vite
- @tanstack/react-router
- @tanstack/router-plugin
- @testing-library/dom
- @testing-library/react
- @vitejs/plugin-react
- atempo-data-access-sqlite
- atempo-errors
- atempo-sdk
- atempo-ui
- canvas-confetti
- class-transformer
- class-validator
- daisyui
- dependency-cruiser
- drizzle-kit
- drizzle-orm
- electron
- electron-builder
- electron-vite
- eslint
- eslint-config-prettier
- eslint-plugin-react
- eslint-plugin-react-hooks
- eslint-plugin-react-refresh
- express
- flasgger
- flask
- globals
- hardhat
- jest
- jsdom
- pg
- prettier
- pydantic
- react
- react-day-picker
- react-dom
- reflect-metadata
- rxjs
- source-map-support
- sqlalchemy
- storybook
- supertest
- swagger-ui-express
- tailwindcss
- ts-jest
- ts-node-dev
- tsconfig-paths
- typescript-eslint
- uqr
- vite
- vitest
- wrangler
- zustand

Context7 envía el nombre de la librería y la pregunta a un servicio de terceros. Evita incluir secretos, datos personales ni código privado en una consulta.
<!-- /delivery-workflow:context7 -->
