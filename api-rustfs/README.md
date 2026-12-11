# api-rustfs

Servicio Express y TypeScript sobre **RustFS** (almacén de objetos compatible con S3). Abre RustFS a través de `data-access/rustfs/` (`@atempo/data-access-rustfs`), enlazado con `link:../data-access/rustfs`; el script `prepare` instala y compila ese paquete. `src/create-app.ts` es el único fichero que lo importa. El `api-router` no habla con RustFS.

Hoy solo expone `GET /health`, que llama a `check()` del paquete: responde `200` con `{ "status": "ok" }` si RustFS y el bucket `justifications` responden, y `503` con `{ "status": "error" }` si `check()` falla (RustFS apagado, bucket borrado o una variable `RUSTFS_*` que falta o no es válida). El cuerpo del 503 no lleva el motivo; el log escribe la línea `health: RustFS no responde (…)` con el `id` del error y la causa, sin su mensaje. No hay rutas de objetos todavía.

## Docker Compose

Después de `docker compose run --rm setup`, desde la raíz ejecuta `docker compose up api-rustfs` para iniciar la API y RustFS. Compose lanza antes `create-bucket`, que crea el bucket `justifications` si no existe; la API solo arranca si termina bien. El servicio monta `data-access/rustfs/` y `errors/node/` y guarda sus `node_modules` en volúmenes. Si tus volúmenes son de antes de ese enlace, repite `docker compose run --rm setup`. La API queda en <http://localhost:3003>; RustFS publica S3 en `localhost:9000` y la consola en `localhost:9001`. Dentro de Compose, la API se conecta a `rustfs:9000`. El volumen compartido `rustfs-data` conserva los objetos al recrear servicios.

Compose usa `RUSTFS_ACCESS_KEY` y `RUSTFS_SECRET_KEY`, compartidas por la API y RustFS. Si no se definen, el entorno de desarrollo usa `atempo` y `atempoatempo`; cámbialas en `.env` antes de exponer los puertos a una red. El workflow `.github/workflows/workstation-test.yml` comprueba el health y escribe y lee un justificante con `submitJustification` y `retrieveJustification` del paquete.

Ejecuta `docker compose run --rm api-rustfs pnpm test`; cambia `test` por `typecheck`, `lint` o `build` para las otras comprobaciones.

## Fronteras entre capas

Después de `docker compose run --rm setup`, ejecuta este comando desde la raíz.

```sh
docker compose run --rm --no-deps api-rustfs pnpm exec depcruise --config .dependency-cruiser.cjs src
```

El comando comprueba los ciclos y que solo `src/create-app.ts` puede importar `@atempo/data-access-rustfs`. El router de health recibe la comprobación por inyección. `Code: check` ejecuta el mismo control para los cambios en `api-rustfs/`. [Mapa de capas y reglas](../docs/ARCHITECTURE.md#verificación-de-fronteras).

## Variables de entorno

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `PORT` | `3003` | Puerto HTTP del servicio |
| `RUSTFS_ENDPOINT` | Obligatoria | Host de RustFS (API S3), sin esquema ni puerto |
| `RUSTFS_PORT` | Obligatoria | Puerto de RustFS |
| `RUSTFS_USE_SSL` | Obligatoria | `true` o `1` para HTTPS; `false` o `0` sin él |
| `RUSTFS_ACCESS_KEY` | Obligatoria | Access key |
| `RUSTFS_SECRET_KEY` | Obligatoria | Secret key |

Las variables `RUSTFS_*` las lee `data-access/rustfs/`. Si falta alguna, o no es válida, `/health` responde `503`. Compose las define en el servicio `api-rustfs`.

En RustFS también existe `RUSTFS_ADDRESS` en el servidor; aquí se reparte en endpoint y puerto para el cliente.

## Arranque

Desde `api-rustfs/`:

```sh
pnpm install
pnpm dev
```

Por defecto escucha en el puerto `3003`. Puedes usar `PORT`.

## Probar con Swagger

1. Con el servicio en marcha (`pnpm dev`), abre `http://localhost:3003/docs/`.
2. En la sección **health**, abre `GET /health` → **Try it out** → **Execute**.
3. Con RustFS en marcha y el bucket creado, la respuesta es `200` con `{ "status": "ok" }`. Si RustFS no responde, es `503` con `{ "status": "error" }`.

El documento OpenAPI en JSON está en `/docs-json`.

Otros comandos, desde `api-rustfs/`:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
