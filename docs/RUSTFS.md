# RustFS

RustFS conserva los justificantes en un bucket privado. Consulta las guías de [instalación local](../rustfs/README.md) y [arranque con Compose](../rustfs/README.md#con-docker).

La API interna con Bearer de `api-rustfs` sube y lee archivos y delega en `data-access/rustfs`. Todavía ningún servidor del proyecto la llama. El que se integre tendrá que comprobar el acceso al aviso y a la ficha antes de llamarla. La consola de RustFS sirve para diagnóstico local. [Contrato HTTP interno](../api-rustfs/README.md#contrato-http-interno).

## Qué hay

No hay tablas. Un bucket y un objeto por archivo:

- Bucket: `justifications`
- Clave: `documentId` (el mismo UUID que guarda la ficha en el contrato), normalizado a minúsculas. La clave contiene solo el UUID.
- Cuerpo: bytes del justificante
- Metadato: `content-type` (MIME; la clave es un UUID sin extensión)

La escritura condicional conserva el primer objeto por clave. Un justificante nuevo requiere un `documentId` nuevo. Un justificante en estado `rejected` admite un único archivo, el original. El contrato de objetos ofrece creación y lectura. El uso de documentos reales requiere acordar los permisos, la conservación y la retirada.

La cadena no guarda el hash del archivo. La integridad del objeto es la del ETag que devuelve RustFS. Si no hay archivo, `documentId` en el contrato es `""`.

## Configuración

En Compose, S3 se publica en `127.0.0.1:9000`, la consola en `127.0.0.1:9001` y la API interna en `127.0.0.1:3003`. Dentro de Compose, `api-rustfs` usa `rustfs:9000` con `RUSTFS_ACCESS_KEY` y `RUSTFS_SECRET_KEY`. El bucket `justifications` se crea con `rustfs/create-bucket.sh` o `pnpm create-bucket`. Compose llama al script desde `create-bucket`.

La subida guarda el `Content-Type` con los bytes. Para probar que ambos persisten, recrea `api-rustfs` y `rustfs` en el mismo proyecto Compose de pruebas y conserva su volumen `rustfs-data`. [Prueba con un archivo sintético](../api-rustfs/README.md#probar-la-persistencia-con-un-archivo-sintético).

## Enlaces

El mapa entre esta base y las otras está en [permanent-data.md](../permanent-data.md).
