# atempo-sdk

Lógica de negocio de aTempo (capas shared, dominio, aplicación, infraestructura mock y composición). No es un servicio HTTP: lo consume `api-router/` mediante `file:../sdk`.

El dominio sigue `postgres/init/01_schema.sql`: `PersonRecord` (tabla `person`, con `organization_id` e `invitation_status`), roles en `person_role` (repositorio mock en mapa aparte) y `OrganizationPerson` como agregado expuesto por los casos de uso. También `course` y matrículas `person_course` en memoria (`InMemoryCourseRepository`): alta mínima de curso, listar cursos de la organización, leer un curso, matricular, desmatricular, listar personas del curso, listar alumnos (rol `student`) y `AssignedCourseCount` real para bloquear borrar o cambiar rol de profesor con asignaciones. Tipos de dominio en `src/domain/`: `Uuid`, `DateOnly` (`scalars.ts`); `Email` (`email.ts`); `WebProfile` (`web-profile.ts`); `TaxId`, `IdentificationDocument`, `ContractAddress` (`identifier.ts`, `contract-address.ts`); `NonEmptyText`, `Phone` (`text.ts`). Los casos de uso parsean en el borde.

La SDK decide el perfil web y normaliza el correo. `api-router/` llama a estas funciones y traduce el resultado a HTTP; Auth0, la verificación del token y las cookies se quedan en el router. `createSdk()` expone, además de los casos de uso, cuatro funciones puras sin dependencias:

- `normalizeEmail(value)` recorta los espacios y pasa el correo a minúsculas, sin validar el formato. `parseEmail` la usa y después valida.
- `findDemoWebProfile(email)` da el perfil de una cuenta de la demo, o `undefined` si el correo no es de la demo.
- `findWebProfile({ email, person })` da el perfil de la demo y, fuera de ella, `admin` si `person` tiene el rol `organization_admin`; si no, `undefined`.
- `getNewAccountWebProfile()` da el perfil de quien se da de alta desde la web: `admin`.

Las dos funciones `find` normalizan el correo que reciben. `src/index.ts` exporta el tipo `WebProfile` (`'admin' | 'student'`).

## Comprobaciones locales

Desde `sdk/`:

```sh
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Docker Compose

Desde la raíz del repositorio, tras `docker compose run --rm setup`:

```sh
docker compose run --rm sdk pnpm test
```

Sustituye `test` por `typecheck`, `lint` o `build`. El servicio `sdk` monta el repositorio en `/work` y el volumen `sdk-node-modules` en `sdk/node_modules`. Si instalaste dependencias en el host, borra `sdk/node_modules/` local antes del primer `setup` en Docker para que el volumen no herede permisos de Windows.