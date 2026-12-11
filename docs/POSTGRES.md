# PostgreSQL core

Uso, configuración y modelo del almacén permanente. Cómo se arranca en el ordenador está en [postgres/README.md](../postgres/README.md). Compose orquesta el mismo PostgreSQL.

Esta base no se abre desde `desktop/` ni desde `api-router/`. Drizzle Studio consulta.

## Qué hay

El core tiene seis tablas con nombres en inglés, claves UUID y tiempos `timestamptz`.

- `organization` — `tax_id` obligatorio y único (NIF, CIF, NIF-IVA, NIE); también único en minúsculas (`organization_tax_id_lower_idx`)
- `person` — `identification_document` y `email` únicos; ambos también únicos en minúsculas (`person_identification_document_lower_idx`, `person_email_lower_idx`); sin `role`; sin contraseña; sin `organization_id`
- `course` — `start_at`, `end_at`, `contract_address` UNIQUE (`0x` + 40 hex del contrato Anvil de ese curso); `contract_address` también único en minúsculas (`course_contract_address_lower_idx`)
- `person_course` — N:N; PK `(person_id, course_id)`
- `role` — tres filas: `organization_admin`, `teacher`, `student`
- `person_role` — N:N `person`–`role`; PK `(person_id, role)`

Un `teacher` y un `organization_admin` pueden coincidir. Un `student` no puede llevar ningún otro rol. El esquema lo impide con un trigger.

Las sesiones de fichaje y la asistencia del modelo operativo viven en SQLite.

La extensión `admin_directory_state` guarda una fila de directorio con una revisión y un estado JSONB. Incluye las organizaciones, las personas, los cursos, las asignaciones y las sesiones programadas. La planificación usa sus propios identificadores y referencia a las personas del directorio. El estado guarda datos de gestión y deja credenciales y contraseñas en sus servicios de identidad. Guarda y restaura las copias del directorio únicamente en infraestructura privada.

## Configuración

El esquema está en `postgres/init/01_schema.sql`. En el host se carga con `psql -f init/01_schema.sql` sobre la base `atempo`, puerto `5432`. Compose lo carga la primera vez que el volumen está vacío y publica PostgreSQL en `127.0.0.1:5433`. Los servicios de Compose se conectan por la red interna a `postgres:5432`. El usuario y la base por defecto son `atempo`. El formato de `contract_address` y `end_at > start_at` son `CHECK` SQL.

Los índices `person_email_lower_idx`, `course_contract_address_lower_idx`, `organization_tax_id_lower_idx` y `person_identification_document_lower_idx` van en ese esquema. Una base Docker ya creada no los tiene hasta aplicar `postgres/init/02_unique_lower.sql`, que es la misma lista para volúmenes que ya corrieron `01_schema.sql`. Si ya hay dos emails, direcciones, `tax_id` o DNI que solo se diferencian en mayúsculas, crear el índice falla: hay que unificar esas filas antes.

`postgres/init/03_admin_directory_state.sql` crea la extensión de administración. Compose la aplica tanto con un volumen nuevo como con uno existente al arrancar `api-postgresql`. El servicio `postgres-admin-migration` ejecuta el script dentro de una transacción. En una instalación nativa, aplica el mismo script sobre la base de `DATABASE_URL`.

```sh
psql --set=ON_ERROR_STOP=1 --single-transaction --file=postgres/init/03_admin_directory_state.sql "$DATABASE_URL"
```

En la tabla operativa `course`, `contract_address` guarda la dirección del contrato Anvil que despliega Hardhat. La extensión admite la planificación con el nombre del curso y sus asignaciones.

## Enlaces

El mapa entre los almacenes operativos está en [permanent-data.md](../permanent-data.md).
