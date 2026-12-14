# Lista de revisión de proyectos

Lista única para revisar un proyecto de aTempo contra la guía de capas y la constitución. Cada punto cita su regla (`R-` de la guía de capas, o el documento que la fija cuando no hay regla `R-`) y dice cómo se comprueba. Los mapas de capas, los comandos de fronteras y las excepciones están en [ARCHITECTURE.md](ARCHITECTURE.md); esta lista los enlaza y no los copia.

## Cómo se aplica

1. Toma la fila de cada punto cuya columna «aplica a» nombra el proyecto que revisas.
2. Lanza la comprobación desde la raíz del repositorio. Sustituye `$SRC` por la carpeta de código del proyecto (tabla siguiente). Cada coincidencia es un hallazgo hasta que quien revisa la descarta por escrito.
3. Antes de ejecutar los comandos, define las opciones de búsqueda en la shell. Las opciones de TypeScript excluyen los tests y `node_modules`; las de Python incluyen archivos Python y excluyen `node_modules`.

   ```zsh
   TS=(--include='*.ts' --include='*.tsx' --exclude='*.spec.ts' --exclude='*.test.ts' --exclude-dir=node_modules)
   PY=(--include='*.py' --exclude-dir=node_modules)
   ```

4. Un comando que hoy no existe en el proyecto figura como **no disponible**: la comprobación es entonces la lectura del patrón.
5. `desktop` y `web` no siguen las cuatro capas (excepción R-GEN-05 de [ARCHITECTURE.md](ARCHITECTURE.md#excepciones-y-decisiones)): solo les aplican los puntos que los nombran.

| Proyecto | `$SRC` |
| --- | --- |
| `sdk` | `sdk/src` |
| `api-router` | `api-router/src` |
| `api-rustfs` | `api-rustfs/src` |
| `api-sqlite` | `api-sqlite/api_sqlite` |
| `desktop` | `desktop/src` |
| `web` | `web/src` |

## Puntos

| N.º | Punto | Regla | Cómo se comprueba | Aplica a |
| --- | --- | --- | --- | --- |
| 1 | Un `catch` vacío o un `except` con `pass` descarta el error sin traducirlo ni relanzarlo | R-ERR-03, R-ERR-09 | Comandos 1, después de la tabla | `sdk`, `api-router`, `api-rustfs`, `api-sqlite`, `desktop`, `web` |
| 2 | La presentación importa infraestructura o el dominio | R-PRE-04, R-FLU-02 | Comandos 2, además del [comando de fronteras](ARCHITECTURE.md#verificación-de-fronteras) | `api-router`, `api-rustfs`, `api-sqlite` |
| 3 | Un service o caso de uso depende de una clase concreta de infraestructura y no de una interfaz inyectada | R-APL-03, R-FLU-01 | Comandos 3 y el [comando de fronteras](ARCHITECTURE.md#verificación-de-fronteras) cuando esté disponible | `sdk`, `api-router` |
| 4 | La infraestructura importa DTOs, controllers o filtros de la presentación | R-FLU-02, R-INF-02 | Comandos 4 y el [comando de fronteras](ARCHITECTURE.md#verificación-de-fronteras) cuando esté disponible. `api-sqlite` no tiene infraestructura propia: la base la abre `data-access/sqlite` | `sdk`, `api-rustfs` |
| 5 | Un código de error SQL (`SQLSTATE`, `errno`, excepción del driver) se interpreta fuera de infraestructura | R-INF-03 | Comandos 5 | `sdk`, `api-router`, `api-sqlite` |
| 6 | La capa de datos no tiene tests contra el almacén real, ni de la traducción de errores | R-TST-03 | Comandos 6. Cada repositorio o cliente de almacén debe tener un test contra el almacén real; sin coincidencias, el punto falla. `api-rustfs` y `api-sqlite` no tienen repositorio ni cliente propio: RustFS lo abre `data-access/rustfs` y la base, `data-access/sqlite`, que tienen sus propios tests | Ninguno hoy |
| 7 | Las fronteras entre capas no se comprueban de forma automática | R-EST-06 | [Comando de fronteras](ARCHITECTURE.md#verificación-de-fronteras) y comandos 7. Sin comando ni configuración, el punto falla; la lista no instala nada | `sdk`, `api-router`, `api-rustfs`, `api-sqlite` |
| 8 | Hay SQL fuera de `data-access` | Constitución [§3, §5 y §8](CONSTITUTION.md) (lecturas y escrituras de datos pasan por `data-access`; sin regla `R-`) | Comandos 8. Cada coincidencia se anota; decide quien revisa si es la consulta de health del propio servicio. En `api-sqlite` no debe salir ninguna: la consulta `SELECT 1` del health vive en `check()` de `data-access/sqlite`. `desktop` queda fuera aunque tenga `desktop/src/main/database.ts`: no sigue las capas (CB-03) | `sdk`, `api-router`, `api-sqlite` |
| 9 | Un registro lleva el objeto del error, su mensaje libre o datos de conexión, o no sigue el formato común (código del error, `desconocida`, `cierre inesperado` o `sin código`; en `api-router`, también `tiempo agotado`) | R-ERR-04, R-ERR-16. El formato de cada paquete y servicio está en la tabla de [«Registro de fallos»](ARCHITECTURE.md#registro-de-fallos); el de `data-access/postgres`, también en su [README](../data-access/postgres/README.md) | Comandos 9; leer también las llamadas de log de varias líneas. En cada coincidencia, solo debe salir un nombre, un código o uno de los textos fijos del formato | `api-router`, `api-rustfs`, `api-sqlite`, `desktop`, `web` |
| 10 | Un servicio de persistencia devuelve datos de prueba, o valores que simulan el almacén, cuando falta su conexión, en vez de fallar | [Errores de dominio](ARCHITECTURE.md#errores-de-dominio) de docs/ARCHITECTURE.md: CONFIGURATION y PERSISTENCE salen como 503 (sin regla R-) | Comandos 10 en el código de producción. Arranca el servicio de prueba sin una variable obligatoria de conexión y comprueba que las rutas de datos responden `503`. En `api-rustfs`, usa un Bearer de pruebas válido y un archivo sintético para probar la subida y la lectura. | api-rustfs, api-sqlite |

## Comandos

Ejecuta cada búsqueda con el $SRC del proyecto que estás revisando.

### 1. Errores descartados

```sh
grep -rnE "${TS[@]}" 'catch[[:space:]]*(\([^)]*\))?[[:space:]]*\{[[:space:]]*\}|\.catch\(\(\)[[:space:]]*=>[[:space:]]*(undefined|\{[[:space:]]*\})\)' "$SRC"
grep -rnE -A1 "${TS[@]}" 'catch[[:space:]]*(\([^)]*\))?[[:space:]]*\{[[:space:]]*$' "$SRC" | grep -E '^[^:]+-[0-9]+-[[:space:]]*[}][[:space:]]*$'
grep -rnE -A1 "${PY[@]}" 'except.*:[[:space:]]*$' "$SRC" | grep -E '^[^:]+-[0-9]+-[[:space:]]*pass([[:space:]]|$)'
```

Las tuberías son operadores de shell reales. Revisa las aperturas cuyo cuerpo está en la línea siguiente.

### 2. Imports desde presentación

En `api-router`, `api-rustfs` y `api-sqlite`, define `$SRC` con la carpeta de código indicada arriba y ejecuta el patrón que corresponda:

```sh
grep -rnE --exclude-dir=node_modules --include='*.controller.ts' --include='*.dto.ts' "from '(pg\b|minio|@atempo/data-access|@aws-sdk/)" "$SRC"
grep -rnE "${TS[@]}" "from '(\.\./)+rustfs" "$SRC/health"
grep -rnE "${PY[@]}" '^(from|import) .*(sqlalchemy|sqlite3|data_access_sqlite)' "$SRC"
```

En `api-sqlite`, aplica las excepciones de Import Linter para `health.py`, `teacher_sessions.py`, `operational_sessions.py` y `student_notices.py`. Cada uno puede importar la raíz pública `data_access_sqlite`. El blueprint del panel también puede importar `data_access_sqlite.teacher_sessions` y el de avisos, `data_access_sqlite.student_notices`. Marca los demás imports del paquete de datos y los de `sqlalchemy` o `sqlite3`. [Excepción R-PRE-04](ARCHITECTURE.md#excepciones-y-decisiones).

### 3. Dependencias de services

```sh
grep -rnE "${TS[@]}" "from '(\.\./)+infrastructure" "$SRC/application" "$SRC/domain"
grep -rnE --exclude-dir=node_modules --include='*.service.ts' "from '.*(/infrastructure/|/postgres/|@atempo/data-access|/pg\b)" "$SRC"
```

### 4. Imports de infraestructura

```sh
grep -rnE "${TS[@]}" "from '.*\.(controller|dto|filter|service)" "$SRC/infrastructure"
grep -rnE "${TS[@]}" "from '(\.\./)+health" "$SRC/rustfs"
```

### 5. Códigos de error SQL

```sh
grep -rniE "${TS[@]}" --exclude-dir=infrastructure '\b(23505|23503|23502|23514|40001)\b|sqlstate|pgcode' "$SRC"
grep -rnE "${PY[@]}" 'SQLAlchemyError|IntegrityError|OperationalError|sqlite3|sqlstate|errno' "$SRC"
```

### 6. Tests de la capa de datos

Hoy no hay comando: ningún servicio del alcance tiene repositorio ni cliente de almacén propio. Los tests de `data-access/rustfs/` y `data-access/sqlite/` se revisan en su paquete.

### 7. Configuración de fronteras

Para TypeScript, cambia `PACKAGE` por el paquete que revisas. Para SQLite, comprueba los contratos en `pyproject.toml`. Ejecuta también el comando del proyecto indicado en [Verificación de fronteras](ARCHITECTURE.md#verificación-de-fronteras).

```sh
PACKAGE=api-router
test -f "$PACKAGE/.dependency-cruiser.cjs"

grep -F '[tool.importlinter]' api-sqlite/pyproject.toml
```

### 8. SQL fuera de data-access

```sh
grep -rniE "${TS[@]}" '\b(select\s.+\sfrom|insert\s+into|delete\s+from|update\s+\w+\s+set)\b' "$SRC"
grep -rniE "${PY[@]}" '\b(select|insert into|delete from|update\s+\w+\s+set)\b' "$SRC"
```

### 9. Registros con errores

Estos patrones detectan cuando se pasa una variable de error como argumento. No marcan texto del mensaje como `logger.error('error al abrir la conexión')`.

```sh
grep -rnE "${TS[@]}" \
  -e '(logger|console)\.[[:alnum:]_]+\([[:space:]]*(error|err|exception|e)[[:space:]]*[,)]' \
  -e '(logger|console)\.[[:alnum:]_]+\([^)]*,[[:space:]]*(error|err|exception|e)[[:space:]]*[,)]' \
  "$SRC"
grep -rnE "${PY[@]}" \
  -e '(logging|logger|log)\.[[:alnum:]_]+\([[:space:]]*(error|err|exception|e)[[:space:]]*[,)]' \
  -e '(logging|logger|log)\.[[:alnum:]_]+\([^)]*,[[:space:]]*(error|err|exception|e)[[:space:]]*[,)]' \
  -e 'print\([[:space:]]*(error|err|exception|e)[[:space:]]*[,)]' \
  -e 'print\([^)]*,[[:space:]]*(error|err|exception|e)[[:space:]]*[,)]' \
  "$SRC"
```

### 10. Datos de prueba en persistencia

```sh
grep -rniE "${TS[@]}" 'sample-data|seed|fixture|faker|demo' "$SRC"
grep -rniE "${PY[@]}" 'sample|seed|fixture|faker|demo' "$SRC"
```

## Estado de la comprobación de fronteras por proyecto

| Proyecto | Comando en [ARCHITECTURE.md](ARCHITECTURE.md#verificación-de-fronteras) |
| --- | --- |
| `sdk` | Disponible con dependency-cruiser `18.7.2` |
| `api-router` | Declarado; configuración instalada (`dependency-cruiser` 18.7.2): disponible |
| `api-postgresql` | Disponible con dependency-cruiser `18.7.2` |
| `api-rustfs` | Disponible con dependency-cruiser `18.7.2` |
| `api-sqlite` | Disponible con Import Linter `2.17` |
| `desktop`, `web` | No aplica |
