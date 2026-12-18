# Cómo contribuir a aTempo

Esta guía explica cómo proponer un cambio en aTempo, desde la issue hasta la pull request. Sigue los pasos en orden. Las personas solo leen la issue y la pull request, así que todo lo que necesiten saber tiene que quedar escrito ahí.

## Contexto

aTempo registra la asistencia de los alumnos de una clase. El repositorio tiene la aplicación de escritorio del profesor (`desktop/`), la web del alumno y la administración (`web/`), los componentes compartidos (`ui/`) y la guía visual (`docs/storybook/`). El [README](../README.md#proyectos) lista todos los proyectos.

Antes de tocar nada, lee estos documentos:

1. [AGENTS.md](../AGENTS.md): las reglas de trabajo de los agentes. Mandan sobre este documento si hay conflicto.
2. [CONSTITUTION.md](CONSTITUTION.md): lo que ya está decidido para construir, como el stack y dónde está cada cosa.
3. [README.md](../README.md): qué hay en el repositorio y cómo se instala.

## Reglas que no se rompen

Haz:

- Trabaja siempre a partir de una issue.
- Abre la pull request contra `staging`, nunca contra `main`.
- Escribe los commits en inglés con [Conventional Commits](https://www.conventionalcommits.org/es/v1.0.0/).
- Pon en la issue toda pregunta o plan que necesite ayuda humana.

No hagas:

- No cambies el stack, la arquitectura ni la base de datos sin una issue aprobada antes.
- No añadas dependencias ni cambies versiones sin una issue aprobada antes.
- No abras una pull request sin una issue enlazada.
- No edites a mano `docs/guia/`: esa carpeta se genera sola.
- No hagas push a `main` ni a `staging`.
- No des por bueno un cambio que no hayas probado.

## Qué cambios se aceptan

- Correcciones de errores.
- Mejoras de las pantallas que ya existen, siguiendo la guía visual.
- Documentación: erratas, explicaciones que faltan o que han quedado desfasadas.
- Pruebas nuevas o mejores.

Cualquier otro cambio necesita una issue aprobada antes de empezar.

## Cómo se escribe la issue

Busca antes en las [issues](https://github.com/venturars/aTempo/issues) si ya existe una parecida. Si no, crea una con este formato:

- **Título** en inglés, empezando por un verbo. Ejemplo: `Fix the date on the attendance list`.
- **Etiqueta** con el tipo de cambio: `feat`, `fix`, `docs` o `chore`.
- **Descripción** en español, con estas tres partes:

```markdown
## Qué hay que hacer
Qué falla o qué falta, y qué debería pasar.

## Qué sigue igual
Lo que este cambio no toca.

## Cómo probarlo
Los pasos para comprobar que funciona.
```

Si es un error, añade en "Qué hay que hacer" los pasos para reproducirlo, lo que esperabas y lo que ha pasado.

Espera a que la issue esté asignada antes de programar. Si no lo está, para y pide la asignación en la issue.

## Flujo de trabajo

Cada paso espera a que el anterior esté hecho.

1. **Localiza la issue** y entiende qué hay que resolver.
2. **Lee la [constitución](CONSTITUTION.md)** y los documentos de la sección "Cómo se escribe el código".
3. **Investiga** cómo se resuelve la tarea.
4. **Sube a la issue** los artefactos `spec.md`, `plan.md` y `tasks.md`.
5. **Resuelve las dudas.** Si quedan preguntas que la issue no recoge, escríbelas en un `questions.md` y súbelo a la issue. No implementes hasta que una persona lo responda.
6. **Crea la rama** desde `staging` con el formato `número-tipo-descripción`. Ejemplo: `72-fix-attendance-date`.
7. **Desarrolla** la tarea.
8. **Prueba** lo desarrollado con las comprobaciones de abajo.
9. **Haz los commits** siguiendo las convenciones de abajo.
10. **Abre una pull request contra `staging`.** En la descripción escribe `Closes #número` con el número de la issue.
11. **Atiende la revisión.** La pull request necesita dos aprobaciones, y una tiene que ser de un code owner. Si piden cambios, súbelos a la misma rama.

Lo que pasa después no es cosa tuya: un code owner lleva `staging` a `main`, y cada cambio en `main` crea una versión nueva y su release.

## Comprobaciones antes de pedir revisión

Los comandos de `pnpm` de `desktop/` y `docs/storybook/` se lanzan en Docker, como explica el [README](../README.md#instalación):

```sh
docker compose run --rm desktop pnpm lint
docker compose run --rm desktop pnpm typecheck
```

Si el cambio toca un almacén, lanza sus pruebas de esquema:

```sh
docker compose run --rm postgres-test
docker compose run --rm sqlite-test
docker compose run --rm rustfs-test
docker compose run --rm blockend pnpm test
```

- `pnpm run test:visual` es la excepción: se lanza en el ordenador, no en Docker.
- Si cambias algo de `docs/storybook` (historias, reglas o vista previa) o de `ui/src/styles` (tokens, temas y reglas de los controles), regenera la guía y comprueba que está al día. Las dos órdenes tienen que salir bien:

```sh
docker compose run --rm storybook pnpm guide
docker compose run --rm storybook pnpm guide:check
```

Si una comprobación falla, arréglala antes de seguir. Si no puedes ejecutarla, dilo en la pull request. No digas que algo funciona si no lo has probado.

## Qué comprueba la CI

Cada pull request a `staging` pasa por GitHub Actions. En draft, [code-check.yml](../.github/workflows/code-check.yml) se salta sus comprobaciones; corren al sacarla de draft.

- Cada paquete que cambia, y los que lo instalan con `file:` (si cambia `ui/`, también `web/`, `desktop/` y `docs/storybook/`), pasa lint, typecheck y el build de Storybook, cuando tiene esos scripts. Un paquete es cualquier carpeta con un `pnpm-lock.yaml`, así que uno nuevo entra solo. Un cambio en `data-access/postgres/` o en `errors/node/` comprueba también `api-postgresql/`. Un cambio en lo compartido (`.github/`, `Dockerfile`, `docker-compose.yml`) comprueba todos.
- Si el paquete tiene el script `test:ci` (sus tests que no necesitan Docker), el job también lo ejecuta, sin tocar el workflow.
- Cuando cambian, `sdk/`, `api-rustfs/` y `api-sqlite/` comprueban además las fronteras entre capas.
- `data-access/sqlite/` y `errors/python/` pasan sus tests con uv en cada pull request.
- Si cambia `desktop/`, `web/` o algo compartido, el job `admin-tests` instala Chromium y ejecuta los tests de administración de desktop con Playwright, sin abrir Electron (`playwright.admin.config.ts`, un solo worker, sin reintentos ni snapshots nuevos). Si no cambia ninguno, el job se salta.

Si una comprobación o esos tests fallan, «Code: check / ci» queda en rojo.

El workflow [workstation-test.yml](../.github/workflows/workstation-test.yml) valida setup, pruebas, HTTP y persistencia en un runner Ubuntu al abrir o actualizar una pull request hacia `staging`, sin secretos y con permisos de solo lectura. También ejecuta el paso «Check blockend» (`docker compose run --rm blockend pnpm test`), entre «Check Node APIs» y «Check SQLite API». Esos tests usan la red interna de Hardhat, así que el workflow no arranca Anvil. Antes de instalar, el paso «Check the dependency folder list» ejecuta [el test de la lista de carpetas de dependencias](../tests/docker-dependency-folders/dependency-folders.test.mjs). Después, «Verify Linux dependencies stay in Docker volumes» recorre [esa lista](../docker/dependency-folders.txt) y falla si alguna de sus carpetas bajo `/work` tiene contenido en el checkout.

## Convenciones de commits

Un commit tiene este formato:

```text
tipo: qué hace el cambio
```

| Tipo | Para qué |
| --- | --- |
| `feat` | Una funcionalidad nueva. |
| `fix` | La corrección de un error. |
| `docs` | Solo documentación. |
| `test` | Pruebas nuevas o cambiadas. |
| `refactor` | Cambia el código sin cambiar lo que hace. |
| `ci` | Los workflows de GitHub Actions. |
| `chore` | Mantenimiento: dependencias, configuración y tareas sin cambio visible. |
| `build` | El empaquetado y las imágenes de Docker. |
| `perf` | Una mejora de rendimiento. |
| `style` | Formato del código, sin cambiar lo que hace. |
| `revert` | Deshace un commit anterior. |

La comprobación de la pull request no revisa los commits de merge.

Los commits deciden la versión, así que elige bien el tipo:

- `feat` sube la versión minor (de 1.2.3 a 1.3.0).
- `fix` y el resto suben la versión patch (de 1.2.3 a 1.2.4).
- Un `!` después del tipo (`feat!:`) o `BREAKING CHANGE` en el cuerpo del commit suben la versión major (de 1.2.3 a 2.0.0). Úsalo solo si el cambio rompe algo que ya funcionaba.

## Cómo se escribe el código

Sigue la documentación de los agentes y de `docs/`. Esos documentos mandan sobre cualquier otra costumbre:

- [AGENTS.md](../AGENTS.md): las reglas de trabajo de los agentes.
- [CONSTITUTION.md](CONSTITUTION.md): lo que ya está decidido para construir.
- [ARCHITECTURE.md](ARCHITECTURE.md): la arquitectura de las APIs, la SDK, la persistencia, la web y el escritorio, y el mapa de capas.
- [STYLE.md](STYLE.md): los temas y la guía visual.
- [TREE.md](TREE.md): el árbol de carpetas de `web/`, `desktop/`, la SDK, `ui/`, las APIs, el acceso a datos, los errores y los almacenes.

Si dos documentos se contradicen, o ninguno cubre tu caso, no decidas por tu cuenta: pregunta en la issue.

## Avisos opcionales de PR en Discord

Al pedir al menos dos revisores en una pull request a `staging`, un bot puede avisar en Discord. El aviso es opcional.

El mensaje lleva una línea separadora, el repositorio, el título de la pull request, los revisores y el enlace. No incluye el cuerpo. Muestra los logins de GitHub aunque no encuentre sus cuentas de Discord, y menciona solo a quienes tengan una asociación verificada.

### Asociar un revisor sin mención

El autor de la pull request o un miembro autorizado del repositorio deja este comentario en ella:

```text
/discord-map LOGIN_GITHUB ID_DISCORD
```

Reemplaza los valores por el login exacto del revisor solicitado y su ID numérico de Discord. Para copiar el ID, activa el modo desarrollador de Discord, abre el menú del usuario y selecciona **Copiar ID de usuario**.

El workflow comprueba que la persona sea revisora y que el ID pertenezca al servidor. Después guarda la asociación y envía una mención adicional. El comentario queda visible en la pull request: no incluyas tokens ni claves.

### Asociaciones fijas

Un administrador puede definir la variable opcional `DISCORD_USER_MAP` en el entorno protegido `discord-pr-notifications`. Es un JSON como `{"login-github":"ID_DE_DISCORD"}`, con un ID numérico real en lugar del marcador.

Una asociación fija tiene prioridad, no caduca y se comprueba contra los miembros del servidor antes de mencionar. Las demás se conservan 48 horas en una caché cifrada. La búsqueda automática acepta diferencias de mayúsculas en el nombre de usuario de Discord.

### Diagnosticar una mención que falta

Un revisor sin mención sale con su login en texto plano y «sin mención de Discord». El log de la acción registra una línea por cada uno, con el prefijo `Reviewer without Discord mention:`, su login y el motivo:

- `no unique exact match`
- `confirmation is not a unique guild member`
- `multiple reviewers resolve to the same Discord user`: una sola línea por incidencia, con los logins de todos los implicados separados por coma.

Un login con saltos de línea o caracteres de control se escribe en una sola línea. El log no incluye IDs de Discord ni tokens.

### Cómo funciona

El workflow `Discord: publish notice` (`.github/workflows/discord-pr-publish.yml`) publica los avisos desde `main` con la acción `.github/actions/discord-pr-notifications`. No ejecuta código de la pull request.

Se dispara cuando termina en `success` uno de estos workflows:

- `PR: check rules` (`.github/workflows/pr-check-rules.yml`), en las pull requests dirigidas a `staging`.
- `Discord: capture confirmation`, con los comentarios de asociación.

El publicador necesita el artefacto `discord-pr-number`, que contiene solo el número de la pull request. `PR: check rules` lo sube al final de su job, después de comprobarla. `Discord: capture confirmation` sube el suyo con `/discord-map`.

No copies a `.github/workflows/` el `discord-pr-trigger.yml` del paquete `delivery-workflow`. Aquí su función la cumple `PR: check rules`, y así el artefacto tiene un solo origen en los eventos de pull request. APM no instala estos workflows ni los incorpora a los pasos de los agentes.

## Licencia

aTempo usa la licencia [Apache 2.0](../LICENSE). Al contribuir, la aportación se publica con esa misma licencia, como dice su sección 5.

Si reutilizas aTempo, conserva el aviso de [NOTICE](../NOTICE) y menciona el proyecto original.
