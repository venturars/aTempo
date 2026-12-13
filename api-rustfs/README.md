# api-rustfs

Servicio interno Express y TypeScript para subir y descargar justificantes. Accede a RustFS a través de `@atempo/data-access-rustfs`, enlazado con `link:../data-access/rustfs`. El script `prepare` instala y compila ese paquete y `src/create-app.ts` conecta sus operaciones con los routers.

## Contrato HTTP interno

Las dos operaciones exigen `Authorization: Bearer <credencial>`. El servicio comprueba la credencial antes de leer el cuerpo o consultar el almacén. El llamante debe ser un servidor que autentique a la persona, compruebe su acceso al aviso asociado y autorice la acción sobre la ficha. Al subir, el llamante vincula el UUID a la ficha. Al descargar, resuelve ese vínculo antes de llamar a la API. Mantén la credencial en el servidor y usa un canal protegido y de acceso controlado para las llamadas en una red de despliegue.

| Operación | Petición | Respuesta |
| --- | --- | --- |
| `PUT /justifications/{document_id}` | Cuerpo binario de 1 byte a 10 MiB (10 485 760 bytes) y `Content-Type` concreto válido | `201`, cuerpo vacío y `Location: /justifications/{uuid-canónico}` |
| `GET /justifications/{document_id}` | UUID del objeto | `200`, bytes originales y `Content-Type` guardado |

El límite de subida se aplica aunque falte `Content-Length`. Envía los bytes del archivo directamente y omite `Content-Encoding` o usa `identity`. La subida admite parámetros MIME vacíos y RustFS guarda el valor de `Content-Type` recibido. RustFS usa el UUID en minúsculas como clave en el bucket privado `justifications`. La escritura condicional conserva el primer archivo aunque el UUID llegue con otro uso de mayúsculas o haya peticiones simultáneas. En una carrera, una escritura aún en curso puede dar `503` y, una vez guardado el objeto, el reintento devuelve `409`.

Las respuestas de objetos llevan `Cache-Control: no-store`. La descarga añade `Content-Disposition: attachment` y `X-Content-Type-Options: nosniff`. Devuelve el `Content-Type` tal como está guardado, incluido `text/plain` sin `charset`. Para objetos antiguos sin MIME, la descarga usa `application/octet-stream`.

Cada `PUT` y `GET` tiene 10 segundos para completar su operación con RustFS. El plazo abarca los reintentos y la lectura completa del objeto antes de iniciar la descarga. Si se agota, la API cancela la operación pendiente y responde `503`. Si venció un `PUT`, RustFS puede haber guardado el objeto antes de que se perdiera la respuesta. Consulta el mismo UUID con `GET` o reintenta el `PUT` con ese UUID. Si el objeto ya está guardado, el `PUT` devuelve `409`.

| HTTP | `code` en la respuesta JSON | Motivo |
| --- | --- | --- |
| `400` | `VALIDATION_FAILED` | UUID o cuerpo inválido, incluido un cuerpo vacío |
| `401` | `UNAUTHORIZED` | Bearer ausente, mal formado o incorrecto. Incluye `WWW-Authenticate: Bearer`. |
| `404` | `JUSTIFICATION_NOT_FOUND` | Clave ausente |
| `409` | `JUSTIFICATION_ALREADY_EXISTS` | Clave ocupada |
| `413` | `PAYLOAD_TOO_LARGE` | El cuerpo supera el límite |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | MIME ausente, inválido o comodín, o codificación no admitida |
| `503` | `SERVICE_UNAVAILABLE` | Token de servicio sin configurar, almacén, bucket o configuración indisponible, o plazo de almacenamiento vencido |
| `500` | `INTERNAL_ERROR` | Error inesperado |

El contrato de error y los registros omiten bytes, identificadores, datos del alumno, credenciales, URL de conexión y detalles libres de errores.

`GET /health` comprueba RustFS y el bucket con `check()`, independientemente de la credencial de justificantes. Responde `200` con `{ "status": "ok" }` o `503` con `{ "status": "error" }`. El log conserva la causa saneada y, para un `AtempoError`, su identificador.

La integración con el flujo de avisos queda pendiente. Antes de usar documentos reales, hay que definir los roles y permisos por ficha y acción, los datos admitidos, el plazo de conservación y quién puede retirar los archivos y cómo, incluidos los que queden sin ficha.

## Docker Compose

Después de `docker compose run --rm setup`, desde la raíz ejecuta `docker compose up api-rustfs` para iniciar la API y RustFS. La API arranca cuando `create-bucket` termina bien. El servicio monta `data-access/rustfs/` y `errors/node/` y guarda sus `node_modules` en volúmenes. Si tus volúmenes son de antes de ese enlace, repite `docker compose run --rm setup`.

Compose publica solo en `127.0.0.1` los puertos `3003` de la API, `9000` de S3 y `9001` de la consola. La API se conecta a `rustfs:9000` en la red interna. El volumen `rustfs-data` conserva los objetos al recrear los dos servicios.

Define `ATEMPO_RUSTFS_SERVICE_TOKEN` en el entorno de Compose o en el `.env` local de la raíz. Compose la pasa solo a `api-rustfs`. `RUSTFS_ACCESS_KEY` y `RUSTFS_SECRET_KEY` son las credenciales de S3 que comparten la API y RustFS. Compose solo les asigna valores de desarrollo cuando no se definen.

Ejecuta `docker compose run --rm api-rustfs pnpm test`. Cambia `test` por `typecheck`, `lint` o `build` para las otras comprobaciones.

## Fronteras entre capas

Después de `docker compose run --rm setup`, ejecuta este comando desde la raíz.

```sh
docker compose run --rm --no-deps api-rustfs pnpm exec depcruise --config .dependency-cruiser.cjs src
```

El comando comprueba los ciclos y que solo `src/create-app.ts` puede importar `@atempo/data-access-rustfs`. La raíz de composición inyecta la comprobación de salud y las operaciones de justificantes en sus routers. `Code: check` ejecuta el mismo control para los cambios en `api-rustfs/`. [Mapa de capas y reglas](../docs/ARCHITECTURE.md#verificación-de-fronteras).

## Variables de entorno

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Dirección de escucha. Compose usa `0.0.0.0` dentro del contenedor. |
| `PORT` | `3003` | Puerto HTTP del servicio |
| `ATEMPO_RUSTFS_SERVICE_TOKEN` | Sin valor predeterminado | Credencial Bearer de ambas rutas de objetos. Si falta o queda vacía, las rutas responden `503`. |
| `RUSTFS_ENDPOINT` | Obligatoria | Host de RustFS (API S3), sin esquema ni puerto |
| `RUSTFS_PORT` | Obligatoria | Puerto de RustFS |
| `RUSTFS_USE_SSL` | Obligatoria | `true` o `1` para HTTPS; `false` o `0` sin él |
| `RUSTFS_ACCESS_KEY` | Obligatoria | Access key |
| `RUSTFS_SECRET_KEY` | Obligatoria | Secret key |

Las variables `RUSTFS_*` las lee `data-access/rustfs/`. Si falta alguna, o no es válida, `/health` responde `503`. Compose las define en el servicio `api-rustfs`.

En RustFS, `RUSTFS_ADDRESS` configura la escucha del servidor. El cliente usa `RUSTFS_ENDPOINT` y `RUSTFS_PORT`.

## Arranque

Con las variables de entorno configuradas, ejecuta desde `api-rustfs/`.

```sh
pnpm install
pnpm dev
```

Por defecto escucha en `127.0.0.1:3003`. En el mismo directorio puedes ejecutar `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`.

## Probar con Swagger

Abre <http://127.0.0.1:3003/docs/>. Ejecuta `GET /health` en **Try it out** para comprobar el almacén. Para probar las operaciones de objetos de la instancia local, pulsa **Authorize**, introduce el token de pruebas y usa un UUID nuevo y un archivo sintético. El documento OpenAPI en JSON está en `/docs-json`.

## Probar la persistencia con un archivo sintético

Desde la raíz, usa el mismo proyecto y volumen `rustfs-data` de tu instancia de pruebas en ambos arranques. Exporta en la terminal el `ATEMPO_RUSTFS_SERVICE_TOKEN` de esa instancia. Si es nueva, puedes generar el token con `openssl rand -hex 24`. El ejemplo deja el objeto sintético en el volumen.

```sh
(
  set -eu
  : "${ATEMPO_RUSTFS_SERVICE_TOKEN:?Exporta el token de la instancia de pruebas}"
  docker compose up -d api-rustfs

  probe_dir=$(mktemp -d ./.rustfs-check.XXXXXX)
  trap 'rm -rf -- "$probe_dir"' EXIT
  document_id=$(uuidgen | tr '[:upper:]' '[:lower:]')
  base_url=http://127.0.0.1:3003
  document_url="$base_url/justifications/$document_id"
  mime=application/x-atempo-probe
  printf 'Authorization: Bearer %s\n' "$ATEMPO_RUSTFS_SERVICE_TOKEN" > "$probe_dir/authorization"
  printf 'Justificante sintético\n' > "$probe_dir/original"

  curl -fsS --max-time 5 --retry 60 --retry-delay 2 \
    --retry-all-errors --retry-max-time 120 "$base_url/health"
  status=$(curl -fsS --write-out '%{http_code}' --output /dev/null --request PUT \
    --header "@$probe_dir/authorization" --header "Content-Type: $mime" \
    --data-binary "@$probe_dir/original" "$document_url")
  test "$status" = 201

  docker compose up -d --force-recreate rustfs api-rustfs
  curl -fsS --max-time 5 --retry 60 --retry-delay 2 \
    --retry-all-errors --retry-max-time 120 "$base_url/health"
  curl -fsS --dump-header "$probe_dir/headers" --output "$probe_dir/download" \
    --header "@$probe_dir/authorization" "$document_url"
  cmp "$probe_dir/original" "$probe_dir/download"
  grep -qi "^Content-Type: $mime[[:space:]]*$" "$probe_dir/headers"
)
```

`Workstation test` comprueba por HTTP la persistencia de bytes y MIME tras recrear la API y RustFS, la conservación del primer archivo ante duplicados y cargas concurrentes, OpenAPI y las respuestas por credencial ausente, clave ausente y almacén caído. La prueba usa credenciales efímeras y archivos sintéticos.
