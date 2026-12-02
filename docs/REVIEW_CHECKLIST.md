# Lista de revisión de proyectos

Lista única para revisar un proyecto de aTempo contra la guía de capas y la constitución. Cada punto cita su regla (`R-` de la guía de capas, o el documento que la fija cuando no hay regla `R-`) y dice cómo se comprueba. Los mapas de capas, los comandos de fronteras y las excepciones están en [ARCHITECTURE.md](ARCHITECTURE.md); esta lista los enlaza y no los copia.

## Cómo se aplica

1. Toma la fila de cada punto cuya columna «aplica a» nombra el proyecto que revisas.
2. Lanza la comprobación desde la raíz del repositorio. Sustituye `$SRC` por la carpeta de código del proyecto (tabla siguiente). Cada coincidencia es un hallazgo hasta que quien revisa la descarta por escrito.
3. Los patrones excluyen `node_modules` y los tests con estas variables: `TS="--include=*.ts --include=*.tsx --exclude=*.spec.ts --exclude=*.test.ts --exclude-dir=node_modules"` en TypeScript y `PY="--include=*.py"` en Python.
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
| 1 | Un `catch` vacío o un `except` con `pass` descarta el error sin traducirlo ni relanzarlo | R-ERR-03, R-ERR-09 | TypeScript: `grep -rnE $TS "catch\s*(\([^)]*\))?\s*\{\s*\}\|\.catch\(\(\)\s*=>\s*(undefined\|\{\s*\})\)" $SRC`, y los `catch (...) {` cuya línea siguiente sea `}`: `grep -rnE -A1 $TS "catch( \([^)]*\))? \{$" $SRC \| grep -E "^\S+-[0-9]+-\s*\}$"`. Python: `grep -rnE -A1 $PY "except.*:$" $SRC \| grep -E "^\S+-[0-9]+-\s*pass\b"` | `sdk`, `api-router`, `api-rustfs`, `api-sqlite`, `desktop`, `web` |
| 2 | La presentación importa infraestructura o el dominio | R-PRE-04, R-FLU-02 | Fronteras: [comando de cada paquete](ARCHITECTURE.md#verificación-de-fronteras) (`depcruise`; no disponible en `api-router`, `api-rustfs` ni `api-sqlite`). Patrón en `api-router`: `grep -rnE --include=*.controller.ts --include=*.dto.ts "from '(pg\b\|minio\|@atempo/data-access\|@aws-sdk/)" api-router/src`. En `api-rustfs`: `grep -rnE $TS "from '(\.\./)+rustfs" api-rustfs/src/health`. En `api-sqlite`: `grep -nE "^(from\|import) .*(sqlalchemy\|database)" api-sqlite/api_sqlite/health.py` y el mismo patrón en cada módulo de rutas. Los imports de `sqlalchemy.exc` (tipos de excepción) y de `check_database` desde `api_sqlite.database` en `health.py` son el uso previsto: se descartan por escrito | `api-router`, `api-rustfs`, `api-sqlite` |
| 3 | Un service o caso de uso depende de una clase concreta de infraestructura y no de una interfaz inyectada | R-APL-03, R-FLU-01 | Fronteras: `depcruise` (no disponible en `sdk` ni `api-router`). Patrón en `sdk`: `grep -rnE $TS "from '(\.\./)+infrastructure" sdk/src/application sdk/src/domain`. En `api-router`: `grep -rnE --include=*.service.ts "from '.*(/infrastructure/\|/postgres/\|@atempo/data-access\|/pg\b)" api-router/src` | `sdk`, `api-router` |
| 4 | La infraestructura importa DTOs, controllers o filtros de la presentación | R-FLU-02, R-INF-02 | Fronteras: `depcruise` (no disponible en `sdk`, `api-rustfs` ni `api-sqlite`). Patrón en `sdk`: `grep -rnE $TS "from '.*\.(controller\|dto\|filter\|service)" sdk/src/infrastructure`. En `api-rustfs`: `grep -rnE $TS "from '(\.\./)+health" api-rustfs/src/rustfs`. En `api-sqlite`: `grep -nE "^(from\|import) .*(health\|app)" api-sqlite/api_sqlite/database.py` | `sdk`, `api-rustfs`, `api-sqlite` |
| 5 | Un código de error SQL (SQLSTATE, `errno`, excepción del driver) se interpreta fuera de infraestructura | R-INF-03 | TypeScript: `grep -rniE $TS --exclude-dir=infrastructure "\b(23505\|23503\|23502\|23514\|40001)\b\|sqlstate\|pgcode" $SRC`. Python: `grep -rnE $PY --exclude=database.py "IntegrityError\|OperationalError\|sqlstate\|errno" $SRC` | `sdk`, `api-router`, `api-sqlite` |
| 6 | La capa de datos no tiene tests contra el almacén real, ni de la traducción de errores | R-TST-03 | Lectura: cada implementación de repositorio o cliente de almacén tiene un test que se conecta al almacén real (no a uno en memoria ni a un doble). Patrón en `api-sqlite`: `grep -rlE "create_engine\|SQLITE_DATABASE_URL" api-sqlite/tests`. En `api-rustfs`: `grep -rlE "RUSTFS_\|S3Client\|minio" api-rustfs/test`. Sin coincidencias, el punto falla | `api-rustfs`, `api-sqlite` |
| 7 | Las fronteras entre capas no se comprueban de forma automática | R-EST-06 | Comando: el de [Verificación de fronteras](ARCHITECTURE.md#verificación-de-fronteras) del paquete. Sin comando en ese apartado, o sin fichero `.dependency-cruiser.cjs` en la raíz del paquete (`ls -a <paquete> \| grep dependency-cruiser`), el punto falla y la lista no instala nada: lo anota la persona que revisa | `sdk`, `api-router`, `api-rustfs`, `api-sqlite` |
| 8 | Hay SQL fuera de `data-access` | Constitución [§3, §5 y §8](CONSTITUTION.md) (lecturas y escrituras de datos pasan por `data-access`; sin regla `R-`) | TypeScript: `grep -rniE $TS "\b(select\s.+\sfrom\|insert\s+into\|delete\s+from\|update\s+\w+\s+set)\b" $SRC`. Python: `grep -rniE $PY "\b(select\|insert into\|delete from\|update\s+\w+\s+set)\b" $SRC`. Cada coincidencia se anota; decide quien revisa si es la consulta de health del propio servicio. En `api-sqlite`, la consulta `SELECT 1` de `database.py` es el health check y es la coincidencia esperada. `desktop` queda fuera aunque tenga `desktop/src/main/database.ts`: no sigue las capas (CB-03) | `sdk`, `api-router`, `api-sqlite` |
| 9 | Un registro lleva el objeto del error, su mensaje libre o datos de conexión, o no sigue el formato común (código del error, `cierre inesperado` o `sin código`) | R-ERR-04, R-ERR-16. El formato común sale de las issues #305, #306 y #314 y está en el [README de `data-access/postgres`](../data-access/postgres/README.md) | TypeScript: `grep -rnE $TS "(logger\|console)\.\w+\(.*\b(error\|err\|exception\|e)\b" $SRC`. Python: `grep -rnE $PY "(logging\|logger\|log)\.\w+\(.*(exc_info\|\b(e\|err\|error\|exc)\b)\|print\(.*\b(e\|err\|error\|exc)\b" $SRC`. Cada coincidencia es una llamada de log que recibe el error: solo debe salir un nombre, un código o uno de los dos textos fijos. El patrón de TypeScript también casa con texto de log que contiene la palabra «error» (por ejemplo `logger.error('error al …')`), así que se esperan falsos positivos y se lee cada coincidencia. Lee también las llamadas de log de varias líneas | `api-router`, `api-rustfs`, `api-sqlite`, `desktop`, `web` |
| 10 | Un servicio de persistencia devuelve datos de prueba, o valores que simulan el almacén, cuando falta su conexión, en vez de fallar | [Errores de dominio](ARCHITECTURE.md#errores-de-dominio) de `docs/ARCHITECTURE.md`: `CONFIGURATION` y `PERSISTENCE` salen como 503 (sin regla `R-`) | Patrón: `grep -rniE $TS "sample-data\|seed\|fixture\|faker\|demo" $SRC` y, en Python, `grep -rniE $PY "sample\|seed\|fixture\|faker\|demo" $SRC`, en el código de producción. Prueba, solo si el servicio tiene rutas de datos: arranca sin la variable de conexión de su almacén y pide cada una; responde `503` y no devuelve filas. Hoy `api-rustfs` y `api-sqlite` solo exponen `/health`: no hay rutas de datos y cuenta solo el patrón | `api-rustfs`, `api-sqlite` |

## Estado de `depcruise` por proyecto

| Proyecto | Comando en [ARCHITECTURE.md](ARCHITECTURE.md#verificación-de-fronteras) |
| --- | --- |
| `sdk` | Declarado; sin configuración instalada: no disponible |
| `api-router` | Declarado; sin configuración instalada: no disponible |
| `api-rustfs`, `api-sqlite` | Sin apartado: no disponible |
| `desktop`, `web` | No aplica |
