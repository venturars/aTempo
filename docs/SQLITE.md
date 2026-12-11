# SQLite operativo

Uso, configuración y modelo de la copia de fichaje. Cómo se arranca en el ordenador está en [sqlite/README.md](../sqlite/README.md). Compose orquesta el mismo Datasette.

Esta base no es el `atempo.sqlite` del escritorio. No se abre desde `desktop/` ni desde `api-router/`. Datasette consulta.

## Qué hay

Dos tablas:

- `session` — `professor_id` (UUID de `person.id`), `late_after_minutes`, `expected_count`, `status` (`open` | `closing` | `closed`), `closed_at` solo en `closed`
- `attendance` — PK `(session_id, student_id)`; una fila por alumno del roster; `status` (`present` | `present_late` | `absent` | `notified_absence`); `check_in_method` (`button` | `qr`); `checked_in_at`. `present` y `present_late` llevan método y hora de fichaje dentro de la sesión; `absent` y `notified_absence` van sin fichaje.

`course_id`, `student_id` y `professor_id` son referencias lógicas al core, no FK entre bases. `python` no comprueba la matrícula.

`expected_count` vive **solo** aquí. No va al contrato.

No hay `absence_notice`, `session_seal`, `recorded_by`, `justification`, `document_id` ni `late_check_in`. Justificación, aviso y documento están en el contrato tras el cierre. El sello se lee con `getSession`.

## Configuración

El esquema está en `sqlite/schema.sql`. Fechas y UUID van como `TEXT`. El esquema solo acepta instantes ISO UTC con milisegundos (`2026-09-01T08:00:00.000Z`) y el SDK guarda los UUID en minúsculas, para que el `CHECK (end_at > start_at)` y la PK de asistencia comparen bien. En asistencia, `present` y `present_late` exigen método y hora; `absent` y `notified_absence` los prohíben. `closed_at` queda vacío mientras la sesión no está `closed`.

Compose aplica `sqlite/schema.sql` al crear `sqlite/data/operational.sqlite`. Los cambios en las restricciones `CHECK` requieren una migración en los ficheros operativos existentes.

`api-sqlite` guarda los datos del panel HTTP en el volumen `api-sqlite-data`. El paquete `data-access/sqlite` crea `teacher_sessions` en esa base al primer acceso a las rutas de sesiones, incluso si el fichero ya existe.

Durante la ventana, esta base guarda el fichaje y el `status`. Al cerrar, esos estados se escriben en el contrato. Después, SQLite copia el `status` de `changeStatus`.

## Enlaces

El mapa entre esta base y las otras está en [permanent-data.md](../permanent-data.md).
