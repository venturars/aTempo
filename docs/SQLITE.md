# SQLite operativo

Uso, configuración y modelo de la copia de fichaje. Cómo se arranca en el ordenador está en [sqlite/README.md](../sqlite/README.md). Compose orquesta el mismo Datasette.

Datasette consulta `sqlite/data/operational.sqlite`. Flask usa su propio fichero para la API operativa y la persistencia del panel. El escritorio usa `desktop/atempo.sqlite`.

## Qué hay

Dos tablas:

- `session` — `professor_id` (UUID de `person.id`), `late_after_minutes`, `expected_count`, `status` (`open` | `closing` | `closed`), `closed_at` solo en `closed`
- `attendance` — PK `(session_id, student_id)`; una fila por alumno del roster; `status` (`present` | `present_late` | `absent` | `notified_absence`); `check_in_method` (`button` | `qr`); `checked_in_at`. `present` y `present_late` llevan método y hora de fichaje dentro de la sesión; `absent` y `notified_absence` van sin fichaje.

`course_id`, `student_id` y `professor_id` son referencias lógicas al core, no FK entre bases. `python` no comprueba la matrícula.

`expected_count` pertenece al modelo operativo y se devuelve en las sesiones de la API operativa.

No hay `absence_notice`, `session_seal`, `recorded_by`, `justification`, `document_id` ni `late_check_in`. Justificación, aviso y documento están en el contrato tras el cierre. El sello se lee con `getSession`.

## Configuración

El esquema está en `sqlite/schema.sql`. Fechas y UUID van como `TEXT`. El esquema acepta instantes ISO UTC con milisegundos (`2026-09-01T08:00:00.000Z`) para que el `CHECK (end_at > start_at)` compare bien. El paquete Python `data-access/sqlite` normaliza los UUID de entrada a minúsculas al validar altas, cambios y consultas. En asistencia, `present` y `present_late` exigen método y hora; `absent` y `notified_absence` los prohíben. `closed_at` queda vacío mientras la sesión no está `closed`.

Compose aplica `sqlite/schema.sql` al crear `sqlite/data/operational.sqlite`. El inicializador `api-sqlite-init` usa el mismo esquema para preparar el fichero en el volumen `api-sqlite-data` antes del arranque de Flask. Volver a aplicar el esquema conserva las filas y definiciones que ya existen. Los cambios en restricciones `CHECK` requieren una migración.

En la base de Flask, `session` y `attendance` conviven con las tablas del panel HTTP. `data-access/sqlite` crea `teacher_sessions` al primer acceso a las sesiones del panel y `check_in_receipts` al guardar el primer recibo. Crea `student_notices` al primer acceso a los avisos de los alumnos. [Contrato HTTP de las tablas operativas](../api-sqlite/README.md#api-operativa).

La API operativa lee y escribe sesiones y fichajes en SQLite. El diseño de Blockend contempla guardar el fichaje y el estado en SQLite durante la ventana, escribir esos estados en el contrato al cerrar y copiar después el estado de `changeStatus` a SQLite.

## Enlaces

El mapa entre esta base y las otras está en [permanent-data.md](../permanent-data.md).
