# rustfs

SDK TypeScript de justificantes de aTempo. Paquete librería dentro de `data-access/`. Guarda y lee objetos S3 en RustFS. No es un servicio HTTP.

Este paquete abre el almacén. `api-rustfs` lo enlaza (`link:../data-access/rustfs`) y usa `check()` para el diagnóstico y `submitJustification` y `retrieveJustification` para las rutas internas de objetos. Todavía ningún servidor del proyecto llama a esas rutas. El que se integre tendrá que autorizar el acceso al aviso y a la ficha antes de delegar. En Compose, `setup` y `api-rustfs` instalan el paquete en el volumen `data-access-rustfs-node-modules`. [Contrato HTTP interno](../../api-rustfs/README.md#contrato-http-interno).

Las funciones públicas reciben y devuelven un objeto (RORO). El cliente S3, los comandos y el almacén viven en `src/rustfs/`. `src/shared/types/` solo tiene tipos: `interface` para `Justification` y `JustificationCreate`. Los `assert*` y `normalizeUuid` viven en `src/shared/validation/`: `assert.ts` con los genéricos y `justification.ts` con los de la entidad. `test/structure.spec.ts` comprueba que `shared/types` no exporta valores y que la API pública no cambia. Los casos de uso validan parámetros, aplican reglas, persisten y sanean la respuesta. Un fallo de tipo o de regla lanza un error de dominio (`ValidationError`, `ConflictError`, `ConfigurationError` o `PersistenceError`). El campo `id` identifica el caso (`justification.document_id.taken`, `rustfs.unmapped`) y `kind` la familia (VALIDATION, NOT_FOUND, CONFLICT, CONFIGURATION o PERSISTENCE). Se busca en el catálogo de `src/shared/errors.ts`. Las clases vienen de `@atempo/errors` (`errors/node/`), y `src/shared/errors.ts` crea `buildError` y `fail` con su `createErrorFactory`. El paquete lanza con `fail(label, reason)`. El SDK no exporta el `S3Client` ni borra objetos.

## Instalar y probar

Desde la raíz del repositorio, en tu ordenador:

```sh
cd data-access/rustfs
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm test` sustituye el driver: RustFS no tiene que estar en marcha.

## Conexión

La conexión real ensambla el endpoint con `RUSTFS_ENDPOINT` (host), `RUSTFS_PORT`, `RUSTFS_USE_SSL`, `RUSTFS_ACCESS_KEY` y `RUSTFS_SECRET_KEY`. Si falta alguna o está vacía, lanza `ConfigurationError` con `rustfs.RUSTFS_ENDPOINT.missing_env` (o la variable que falte). `RUSTFS_ENDPOINT` es solo el host (`rustfs`, `127.0.0.1`), igual que en `api-rustfs` y `docker-compose.yml`: un valor con esquema o puerto, como el `http://127.0.0.1:9000` de `rustfs/.env.example`, lanza `ConfigurationError`. `RUSTFS_PORT` tiene que ser un número de 1 a 65535. `RUSTFS_USE_SSL` `true` o `1` usa HTTPS y `false` o `0`, HTTP, sin distinguir mayúsculas. Otro valor lanza `ConfigurationError`. El `S3Client` usa `forcePathStyle: true` y `region: "us-east-1"`.

`check()` envía `HeadBucket` al bucket `justifications` y devuelve `{ ok: true }`.

El bucket es `justifications`. La clave es el `document_id` UUID en minúsculas, sin `courseId` ni `studentId` en la ruta. `content_type` MIME es obligatorio. Un put es un solo `PutObject` con `IfNoneMatch: '*'`: RustFS no sobrescribe una clave que ya existe y responde 412, que el paquete lanza como `ConflictError` con `justification.document_id.taken`. Un 409 `ConditionalRequestConflict` (otra escritura sobre la misma clave en curso) es `PersistenceError`, porque esa otra escritura puede fallar; quien llama puede reintentar. Si falta el bucket, `NoSuchBucket` es `PersistenceError`. RustFS respeta `IfNoneMatch` desde la 1.0.0-alpha.47; Compose usa la 1.0.3.

Si el objeto existe, `retrieveJustification` devuelve `{ justification: { document_id, content_type, body, etag } }`. Si le falta `Content-Type`, usa `application/octet-stream` como `content_type`. Devuelve `{ justification: null }` cuando `GetObject` indica `NoSuchKey` y el estado HTTP, si lo hay, es 404. Un 404 sin cuerpo que el SDK identifica como `NotFound` lanza `PersistenceError` con el error original en `cause`.

`submitJustification` y `retrieveJustification` cancelan la operación con RustFS a los 10 segundos, incluida la lectura del cuerpo, y lanzan `PersistenceError`. Una subida cancelada puede haber quedado guardada: consulta el mismo UUID o reintenta, y si el objeto ya existe recibirás `ConflictError`.

`checkDocumentIdTaken` devuelve `{ taken: true }` si `HeadObject` encuentra el objeto. Si el error indica `NoSuchKey` o trae el código S3 explícito `NotFound`, consulta el bucket con `HeadBucket` siempre que el estado HTTP, si lo hay, sea 404.

RustFS también devuelve un 404 sin código S3 cuando falta la clave o el bucket. El SDK lo llama `NotFound`. En este caso el paquete solo envía `HeadBucket` si la cabecera `x-amz-request-id` de la respuesta original contiene al menos un carácter que no sea un espacio en blanco. Ante un 404 sin identificar, el paquete lanza `PersistenceError` sin consultar el bucket, aunque el SDK rellene `$metadata.requestId`. También lanza `PersistenceError` ante un 403 de `HeadObject`, un código de otro recurso como `NoSuchBucket` o un fallo de red o del servicio en esa operación. En estos casos, `cause` conserva la excepción de `HeadObject`.

Si `HeadBucket` tiene éxito o responde 403, el paquete devuelve `{ taken: false }`. El paquete acepta ese 403 porque algunas credenciales solo permiten consultar objetos. Ante cualquier otro fallo de esta segunda consulta, lanza `PersistenceError` con la excepción de `HeadBucket` en `cause`. Un 404 en esta operación indica que falta el bucket.
