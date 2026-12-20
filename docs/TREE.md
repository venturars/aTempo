# Árbol de `web/`

Este documento no es exhaustivo hoy. Los ficheros de la raíz del repositorio para el despliegue (`Caddyfile`, `docker-compose.production.yml`, `deploy/`, `scripts/apply-*.sh`, `scripts/smoke-deploy.sh` y `tests/deployment/`) no tienen bloque propio aquí.

```text
web/
  package.json           # Vite, React y TanStack Router; wrangler y @cloudflare/workers-types para el Worker; pnpm 10.33.0
  pnpm-lock.yaml
  eslint.config.mjs      # las mismas reglas que ui/
  README.md              # inicio de sesión Auth0, admin y portal del alumno
  deploy/
    worker.ts            # Worker: sirve el estático y reenvía /api al router
    wrangler.toml        # configuración del Worker; sin API_ORIGIN (keep_vars), el valor real se fija al desplegar
    tsconfig.json        # comprueba worker.ts con los tipos de Workers
  src/
    admin/
      adminStore.ts      # estado del panel, carga y mutaciones confirmadas
      adminApi.ts        # cliente HTTP del directorio y de la planificación
      AdminLayout.tsx    # panel Auth0, navegación, tema y salida
      AdminHome.tsx
      PeopleScreen.tsx   # PeopleTable va por páginas
      CoursesScreen.tsx  # CoursesTable va por páginas
      CourseDetails.tsx  # detalle reutilizado para gestión y Mis clases; sesiones y alumnos por páginas
      SessionDetails.tsx # listado pendiente del curso
      PersonForm.tsx     # creación y edición de personas
      CourseForm.tsx     # creación y edición de cursos
      SessionForm.tsx    # creación y edición de sesiones
      DeleteConfirmation.tsx # confirmación compartida de borrado
      adminUi.tsx
      adminText.tsx      # textos de la administración: proveedor de idioma, useAdminText y useAdminDate
      locales/
        es.json          # textos originales y reserva
        en.json
    shared/
      apiUrl.ts          # base de la API: VITE_API_BASE_URL, por defecto /api
      ThemeToggle.tsx    # control existente compartido con StudentLayout
      PagedListFooter.tsx # rango y páginas de una lista, con los textos traducidos
      pageSize.ts        # 10 elementos por página
    routes/
      admin.tsx
      admin/
        index.tsx
        people.tsx
        courses/index.tsx
        courses/$courseId.tsx
        sessions/$sessionId.tsx
        my-classes/index.tsx
        my-classes/$courseId.tsx
        my-classes/$courseId.index.tsx
        my-classes/$courseId.$sessionId.tsx
      student/           # pantallas del portal del alumno
    student/             # vistas, datos y layout del alumno
      history/
        studentAttendancesApi.ts   # consulta la asistencia del alumno autenticado
        studentAttendancesStore.ts # mantiene las marcas en memoria por sesión
      notice/
        NoticeScreen.tsx         # formulario de Avisar
        DayField.tsx             # selector del día
        TimeField.tsx            # selector de la hora
        NoticesStatus.tsx        # carga o fallo de la lectura de avisos
        studentNotices.ts        # tipos del aviso y borrado de los guardados en el navegador
        studentNoticesApi.ts     # envía y consulta los avisos en el router
        studentNoticesStore.ts   # avisos en memoria por sesión
    session/             # sesión recuperada del router y rutas protegidas
    styles/app.css       # importa las hojas de atempo-ui
    routeTree.gen.ts     # generado por Vite, no se edita a mano
```

Las pruebas focales de admin están en `desktop/tests/admin-store.spec.ts` y `desktop/tests/admin-web.spec.ts`, con `desktop/playwright.admin.config.ts`. Esa configuración también ejecuta `desktop/tests/web-student.spec.ts`, las capturas de las pantallas del alumno en los dos temas, `desktop/tests/web-history-filters.spec.ts` (lógica de filtros y porcentaje en `web/src/student/history/studentHistoryFilters.ts`), `desktop/tests/web-student-history-filters.spec.ts` y `desktop/tests/capture-student-history-filters.spec.ts` para filtros y paginación del resumen del alumno en el navegador, y `desktop/tests/list-pagination.spec.ts`, el marcado de cada lista paginada; sus capturas están en `list-pagination-visual.spec.ts`, dentro de `test:visual`.

# Árbol de almacenes

Cada almacén se instala y arranca en el ordenador. Compose orquesta los mismos procesos. No forman parte de `desktop/` ni de `api-router/`.

```text
postgres/
  README.md
  .env.example
  package.json
  pnpm-lock.yaml
  tsconfig.json
  drizzle.config.ts
  init/01_schema.sql
  init/02_unique_lower.sql
  init/03_admin_directory_state.sql
  init/04_admin_directory_records.sql
  test/run.sh
  test/valid.sql
sqlite/
  README.md
  schema.sql
  test/run.sh
  test/valid.sql
rustfs/
  README.md
  .env.example
  .gitignore
  create-bucket.sh
  package.json
  pnpm-lock.yaml
  scripts/run-start.mjs
  scripts/start.sh
  scripts/start.ps1
  scripts/create-bucket.mjs
  test/run.sh
blockend/
  README.md
  .env.example
  package.json
  hardhat.config.cjs
  contracts/CourseAttendance.sol
  abi/CourseAttendance.json
  sourcify/
  scripts/load-env.cjs
  scripts/publish-abi.cjs
  scripts/serve-abi.cjs
  scripts/deploy.cjs
  test/CourseAttendance.cjs
  test/publish-abi.cjs
docs/POSTGRES.md
docs/SQLITE.md
docs/RUSTFS.md
docs/BLOCKEND.md
permanent-data.md
```

# Árbol de `data-access/`

```text
data-access/
  README.md
  postgres/                 # @atempo/data-access-postgres
    package.json            # @atempo/errors: link:../../errors/node; prepare compila errors/node/
    pnpm-lock.yaml
    .npmrc
    tsconfig.json
    tsconfig.build.json
    eslint.config.mjs
    README.md
    src/
      index.ts
      shared/
        errors.ts           # catálogo (reasons, labels, mensajes), buildError() y fail()
        types/              # solo tipos: interface por entidad, RoleName y derivados
          course.ts
          organization.ts
          person-course.ts
          person-role.ts
          person.ts
          role.ts
        validation/         # assert*, normalize*, is* y ROLE_NAMES
          assert.ts         # genéricos: string, uuid, fecha, objeto
          course.ts
          organization.ts
          person-course.ts
          person-role.ts
          person.ts
          role.ts
      admin-directory/    # registros del directorio y confirmación por revisión
        directory-records.ts
        patch-admin-directory-state.ts
        retrieve-admin-directory-state.ts
        save-admin-directory-state.ts
      postgres/
        check.ts            # check(): SELECT 1
        columns.ts          # Proyección ISO UTC y YYYY-MM-DD
        map-error.ts        # 23505/23503 y P0001 de person_role_student_is_exclusive a errores de aTempo
        pool.ts             # Pool con DATABASE_URL, timeout 3 s, withTransaction
        queries/            # SQL por entidad
          course.ts
          organization.ts
          person-course.ts
          person-role.ts
          person.ts
          role.ts
        executors/          # Ejecutan las queries
          course.ts
          id-row.ts
          organization.ts
          person-course.ts
          person-role.ts
          person.ts
          require-row.ts
          role.ts
          run-parent-delete.ts
        rows/               # personFromRow y courseFromRow: forma de la fila leída
          course.ts
          person.ts
      organizations/
        modify-organization.ts
        register-organization.ts
        remove-organization.ts
        retrieve-all-organizations.ts
        retrieve-organization-by-id.ts
        rules.ts
      people/
        add-person.ts
        modify-person.ts
        remove-person.ts
        retrieve-all-persons.ts
        retrieve-person-by-id.ts
        rules.ts
      courses/
        add-course.ts
        modify-course.ts
        remove-course.ts
        retrieve-all-courses-by-organization.ts
        retrieve-all-courses.ts
        retrieve-course-by-id.ts
        rules.ts
      roles/
        assign-role.ts
        change-role.ts
        retrieve-all-person-roles.ts
        retrieve-all-persons-by-role.ts
        retrieve-all-roles-by-person.ts
        retrieve-all-roles.ts
        revoke-role.ts
        rules.ts
      enrollment/
        enroll-person.ts
        retrieve-all-courses-by-person.ts
        retrieve-all-person-courses.ts
        retrieve-all-persons-by-course.ts
        unenroll-person.ts
    test/
      jest.json
      helpers.ts
      postgres.spec.ts
      types.spec.ts
      reads.spec.ts
      live-reads.spec.ts    # lecturas contra PostgreSQL real; se salta sin DATABASE_URL
      filters.spec.ts
      writes.spec.ts
      rules.spec.ts
      pool.spec.ts
      errors.spec.ts
      structure.spec.ts     # shared/types sin valores y API pública
  sqlite/
    pyproject.toml          # atempo-data-access-sqlite; atempo-errors editable desde ../../errors/python
    uv.lock
    README.md
    data_access_sqlite/
      __init__.py           # API pública
      teacher_sessions.py   # estado del panel y escrituras condicionadas a la revisión
      student_notices.py    # avisos de los alumnos
      shared/
        errors.py           # catálogo (reasons, labels, mensajes), build_error() y fail()
        types/              # contratos: modelos Pydantic estrictos e inmutables y alias Literal
          contract.py       # Contract: base común (strict, frozen, campos ausentes a None)
          session.py        # SessionCreate, Session, SessionStatus
          attendance.py     # Attendance, AttendanceStatus, PresentStatus, AbsentStatus
        validation/
          assert_values.py  # assert_* genéricos: string, uuid, instante, entero
          fields.py         # tipos de campo (Uuid, Instant…) que validan con assert_*
          model.py          # validate_model(Modelo, valor): valida y nunca deja salir un error de Pydantic
          attendance.py     # assert_checked_in_at_in_session: fichaje dentro de la sesión
      sqlite/
        columns.py
        pool.py             # SQLITE_DATABASE_URL, BEGIN y BEGIN IMMEDIATE; con libsql:// o https:// abre la ruta Turso
        turso.py            # conexión a Turso por HTTP con TURSO_AUTH_TOKEN
        check.py            # check(): lee el catálogo principal de SQLite
        bootstrap.py        # aplica el esquema que usa api-sqlite-init
        map_error.py        # UNIQUE/FK a errores de aTempo
        queries/            # SQL por entidad
          teacher_sessions.py # tabla del contrato HTTP del panel
          student_notices.py  # tabla de los avisos
        executors/          # Ejecutan las queries
        rows/               # session_from_row, attendance_from_row: forma de la fila leída
      session/
        retrieve_session_with_attendances.py # lee la sesión y sus fichajes en una transacción
      attendance/
    tests/
      helpers.py
      test_sqlite.py
      test_errors.py
      test_types.py
      test_reads.py
      test_filters.py
      test_writes.py
      test_rules.py
      test_structure.py     # shared/types solo con modelos y alias; API pública
      test_operational_schema.py # inicialización y lectura compuesta en disco
      test_teacher_sessions.py
      test_student_notices.py
  rustfs/                         # @atempo/data-access-rustfs; @aws-sdk/client-s3 3.943.0
    package.json
    pnpm-lock.yaml
    .npmrc
    .prettierrc
    eslint.config.mjs
    tsconfig.json
    tsconfig.build.json
    README.md
    src/
      index.ts
      shared/
        errors.ts           # catálogo (reasons, labels, mensajes), buildError() y fail()
        types/
          justification.ts  # interface Justification y JustificationCreate; solo tipos
        validation/
          assert.ts         # assert* genéricos y normalizeUuid
          justification.ts  # assertJustificationCreate y assertJustification
      rustfs/
        client.ts
        map-error.ts
        check.ts
        commands/
          justification.ts
        store/
          justification.ts
      justification/
        submit-justification.ts
        retrieve-justification.ts
        check-document-id-taken.ts
    test/
      jest.json
      helpers.ts
      check.spec.ts
      client.spec.ts
      deadlines.spec.ts
      errors.spec.ts
      types.spec.ts
      writes.spec.ts
      reads.spec.ts
      structure.spec.ts   # shared/types sin valores; API pública
```

# Árbol de `errors/`

```text
errors/
  node/
    package.json            # @atempo/errors, main y types en dist/
    pnpm-lock.yaml
    .npmrc
    tsconfig.json
    tsconfig.build.json
    eslint.config.mjs
    README.md
    src/
      index.ts
      errors.ts             # AtempoError, subclases por kind y labelParts()
      fail.ts               # createErrorFactory(catalog): buildError() y fail()
    test/
      jest.json
      errors.spec.ts
      structure.spec.ts     # API pública: valores y tipos de src/index.ts
  python/
    pyproject.toml          # atempo-errors, sin dependencias
    uv.lock
    README.md
    atempo_errors/
      __init__.py
      errors.py             # AtempoError, subclases por kind y label_parts()
      fail.py               # create_error_factory(catalog): build_error() y fail()
    tests/
      test_errors.py
```

# Árbol de `sdk/`

```text
sdk/
  README.md
  package.json           # atempo-sdk; pnpm 10.33.0; no es un servicio HTTP
  pnpm-lock.yaml
  tsconfig.json
  tsconfig.build.json
  eslint.config.mjs
  .prettierrc
  src/
    index.ts
    shared/
      result.ts          # Result ok | err
      app-error.ts       # VALIDATION, FORBIDDEN, CONFIGURATION, PERSISTENCE, CONFLICT, NOT_FOUND, AI_UNAVAILABLE; reason opcional
    domain/
      email.ts             # Email, normalizeEmail
      email.spec.ts
      web-profile.ts       # WebProfile: perfil de la demo, admin por rol, alta web
      web-profile.spec.ts
      identifier.ts        # TaxId, IdentificationDocument
      text.ts              # NonEmptyText, Phone
      invitation-status.ts
      scalars.ts           # Uuid, DateOnly
      scalars.spec.ts      # parseDateOnly con fechas inexistentes y bisiestas
      person-record.ts     # tabla person
      person-role.ts       # tabla person_role
      person.ts            # OrganizationPerson = record + roles
      organization.ts
      person-repository.ts
      course.ts
      course-repository.ts
      enrollment-repository.ts
      contract-address.ts
      assigned-course-count.ts   # puerto AssignedCourseCount: cursos asignados a una persona
      instant.ts                 # parseInstant: fecha ISO 8601
      organization-repository.ts
      person-fields.ts           # normalizePersonFields: campos de una persona
      roles.ts                   # combinaciones de roles válidas y comprobación de cada rol
      uniqueness.ts              # unicidad del TaxId de la organización y de las claves de la persona (correo y documento)
      attendance-errors.ts       # códigos de sesión, asistencia y avisos y fábrica attendanceError
      class-notice.ts            # aviso de retraso o ausencia y sus reglas
      class-notice-repository.ts # puerto para guardar y leer avisos
      attendance-record.ts       # registro de asistencia y registro pendiente
      class-session.ts           # abrir y cerrar la sesión
      class-session.spec.ts
      admin-directory-state.ts   # estado versionado y puerto de persistencia
      planning.ts                # cursos y sesiones programadas
      planning-repository.ts
      next-scheduled-session.ts  # elige el primer inicio futuro por fecha y minuto civiles
      next-scheduled-session.spec.ts
      check-in-code.ts           # código del QR: periodos de 30 s y FNV-1a
      check-in-code.spec.ts
      arrival.ts                 # llegada de un alumno: presente o tarde
      arrival.spec.ts
      attendance-correction.ts   # corrección desde el panel
      attendance-correction.spec.ts
      teacher-session-repository.ts # puerto para leer y guardar el estado del panel
      attendance-trends.ts   # TrendInput, TrendPattern, AttendanceTrends y su validación
      trends-detector.ts     # puerto TrendsDetector
      organization-dashboard.ts  # tipos y cálculo del Resumen de la organización
      organization-dashboard.spec.ts
      operational-session-repository.ts # puerto de lectura de sesiones y fichajes de la API operativa
    application/
      after-auth.ts
      admin-directory-runner.ts  # carga del directorio y confirmación por revisión
      manage-planning-courses.ts
      manage-scheduled-sessions.ts
      get-next-scheduled-session.ts # consulta la planificación según la matrícula del alumno
      get-next-scheduled-session.spec.ts
      get-organization-dashboard.ts # autoriza y reúne directorio y sesiones para el Resumen
      get-organization-dashboard.spec.ts
      planning-access.ts
      create-organization.ts
      create-course.ts
      list-courses.ts
      get-course.ts
      modify-course.ts
      remove-course.ts
      enroll-person-in-course.ts
      unenroll-person-from-course.ts
      list-course-people.ts
      list-course-students.ts
      detect-attendance-trends.ts
      teacher-sessions.ts # operaciones del panel sobre el repositorio de sesiones
      submit-notice.ts
      list-course-notices.ts
      list-student-notices.ts
      notices.spec.ts
      invite-person.ts
      directory.spec.ts
      after-auth.spec.ts
      enrollments.spec.ts
      detect-attendance-trends.spec.ts
    infrastructure/
      postgres-health-client.ts
      postgres-admin-directory-store.ts
      sqlite-teacher-session-client.ts # acceso HTTP a api-sqlite
      sqlite-notice-client.ts # acceso HTTP a las rutas de avisos de api-sqlite
      sqlite-notice-client.spec.ts
      sqlite-operational-session-client.ts # lectura HTTP de la API operativa de api-sqlite
      sqlite-operational-session-client.spec.ts
      in-memory-planning-repository.ts
      in-memory-person-repository.ts
      in-memory-course-repository.ts
      groq-trends-client.ts  # TrendsDetector con la API de Groq
    composition/
      create-directory.ts
      create-sdk.ts
      persistence-mode.ts  # lee ATEMPO_PERSISTENCE: development o production
      create-sdk.spec.ts
```

# Árbol de `ui/`

```text
ui/
  README.md
  package.json           # atempo-ui; código TypeScript sin compilar; react como peerDependency
  pnpm-lock.yaml
  tsconfig.json
  vitest.config.ts       # Vitest con jsdom
  eslint.config.mjs
  .prettierrc.yaml
  .prettierignore
  eslint/
    daisyClasses.mjs     # regla que desktop/ y web/ añaden a su ESLint: clases con componente
  src/
    index.ts             # lo que importan las apps
    classNames.ts        # une clases sin las vacías
    polymorphic.ts       # tipo de las props con `as`
    alert/Alert.tsx      # aviso: variant y tone; el role lo pone quien lo usa
    badge/Badge.tsx      # etiqueta: variant, tone y size
    button/
      Button.tsx         # botón: variant, tone, size y shape; buttonClassName para el Link del router
      ButtonGroup.tsx    # botones pegados (join); ButtonGroupItem para otra pieza
    link/TextLink.tsx    # enlace de texto; textLinkClassName para el Link del router
    spinner/Spinner.tsx  # spinner con label o decorativo
    pagination/
      Pagination.tsx     # nav con ButtonGroup y Button; textos y tamaño por props
      ListPages.tsx      # rango y Pagination debajo de una lista; nada con una página
      pageItems.ts       # botones de página con huecos; clampPage
      usePagination.ts   # corta una lista en el cliente
    styles/
      tokens.css         # tamaños, los dos temas, tipografía y fuentes
      components.css     # ajustes de daisyUI y clases propias
      fonts/             # Geist e Inter, woff2 con licencia OFL
  test/
    Alert.test.tsx
    Badge.test.tsx
    Button.test.tsx
    ListPages.test.tsx
    pageItems.test.ts
    Pagination.test.tsx
    Spinner.test.tsx
    TextLink.test.tsx
    usePagination.test.tsx
```

# Árbol de `api-sqlite/`

```text
api-sqlite/
  pyproject.toml
  README.md
  api_sqlite/
    __init__.py
    __main__.py
    app.py
    config.py
    health.py
    teacher_sessions.py   # rutas internas para la SDK
    operational_sessions.py # rutas operativas con Bearer
    student_notices.py    # rutas internas de avisos, con Bearer
    service_auth.py       # comprobación del Bearer de servicio
  tests/
    test_health.py
    test_operational_sessions.py # acceso, contrato HTTP y persistencia
    test_structure.py
    test_teacher_sessions.py
    test_student_notices.py
```

# Árbol de `api-postgresql/`

```text
api-postgresql/
  package.json
  pnpm-lock.yaml
  .npmrc
  .dependency-cruiser.cjs    # fronteras entre capas
  nest-cli.json
  tsconfig.json
  tsconfig.build.json
  eslint.config.mjs
  README.md
  src/
    main.ts                  # puerto 3001, o PORT
    configure-app.ts         # CORS, ValidationPipe, filtro de errores, Swagger /docs
    app.module.ts
    domain-error.filter.ts   # errores de data-access/postgres a HTTP
    admin-directory/         # API interna de revisiones con credencial de servicio
      admin-directory.controller.ts
      admin-directory.dto.ts
      admin-directory.guard.ts
      admin-directory.module.ts
      admin-directory.repository.ts
    shared/
      describe-error.ts      # qué se escribe de un fallo en el log
    health/
      health.module.ts
      health.controller.ts
      health.service.ts
      database-check.ts      # contrato: ¿responde la base?
      health-response.dto.ts
    person/
      person.module.ts
      person.controller.ts     # GET /person, GET /person/:id, POST /person, PATCH y DELETE /person/:id
      person.service.ts
      person.repository.ts     # contrato
      person-response.dto.ts
      create-person.dto.ts
      patch-person.dto.ts
    course/
      course.module.ts
      course.controller.ts
      course.service.ts
      course.repository.ts     # contrato
      course-response.dto.ts
      create-course.dto.ts
      patch-course.dto.ts
    person-role/
      person-role.module.ts
      person-role.controller.ts    # GET y POST /person-role
      person-role.service.ts
      person-role.repository.ts   # contrato
      create-person-role.dto.ts
      person-role-response.dto.ts
    person-course/
      person-course.module.ts
      person-course.controller.ts  # GET, POST /person-course y DELETE /person-course/:personId/:courseId
      person-course.service.ts
      person-course.repository.ts  # contrato
      person-course-response.dto.ts
      create-person-course.dto.ts
    organization/
      organization.module.ts
      organization.controller.ts   # GET, POST /organization y GET, PATCH, DELETE /organization/:id
      organization.service.ts
      organization.repository.ts   # contrato
      organization-response.dto.ts
      create-organization.dto.ts
      patch-organization.dto.ts
      register-organization-response.dto.ts
    postgres/
      postgres.module.ts
      postgres-connection.ts   # cierra las conexiones del paquete
      read-stored-data.ts      # una fila guardada que no vale responde 503
      admin-directory/
        data-access-admin-directory.repository.ts
      health/
        data-access-database-check.ts
      person/
        data-access-person.repository.ts
      course/
        data-access-course.repository.ts
      person-role/
        data-access-person-role.repository.ts
      person-course/
        data-access-person-course.repository.ts
      organization/
        data-access-organization.repository.ts
  test/
    health.e2e-spec.ts
    course.e2e-spec.ts
    data-access.e2e-spec.ts
    stored-data.e2e-spec.ts
    domain-error.e2e-spec.ts
    missing-database-url.e2e-spec.ts
    person.e2e-spec.ts
    person-role.e2e-spec.ts
    person-course.e2e-spec.ts
    organization.e2e-spec.ts
    swagger.e2e-spec.ts
    jest-e2e.json
    db/                      # tests contra PostgreSQL (pnpm test:db)
      admin-directory-state.db-spec.ts
      course.db-spec.ts
      health.db-spec.ts
      person.db-spec.ts
      person-role.db-spec.ts
      person-course.db-spec.ts
      organization.db-spec.ts
      test-app.ts
      test-database.ts
      jest.json
```

# Árbol de `api-rustfs/`

`src/justifications/` agrupa el router de objetos, el puerto de almacenamiento inyectado y la comprobación de la credencial Bearer. `test/justifications.e2e-spec.ts` cubre el contrato HTTP y `test/justifications-deadline.e2e-spec.ts`, el plazo de almacenamiento.

```text
api-rustfs/
  package.json
  pnpm-lock.yaml
  .npmrc
  tsconfig.json
  tsconfig.build.json
  eslint.config.mjs
  README.md
  src/
    main.ts
    create-app.ts
    configure-app.ts
    health/
      health-router.ts
      health-response.ts
      storage-check.ts
    justifications/
      justification-storage.ts
      justifications-router.ts
      require-service-token.ts
    shared/
      describe-error.ts
    openapi/
      document.ts
  test/
    describe-error.e2e-spec.ts
    health.e2e-spec.ts
    justifications.e2e-spec.ts
    justifications-deadline.e2e-spec.ts
    structure.e2e-spec.ts
    swagger.e2e-spec.ts
    jest-e2e.json
```

# Árbol de `api-router/`

```text
api-router/
  package.json           # dependencia file:../sdk (atempo-sdk)
  pnpm-lock.yaml
  .dependency-cruiser.cjs # fronteras entre capas
  .npmrc
  nest-cli.json
  tsconfig.json
  tsconfig.build.json
  eslint.config.mjs
  README.md
  .env.example           # nombres GROQ_API_KEY y GROQ_MODEL, sin valores
  src/
    main.ts
    configure-app.ts   # CORS, ValidationPipe, filtro de errores del contrato, Swagger /docs
    app.module.ts      # monta attendance/ siempre y mock-api/ solo con API_MOCK=true fuera de producción; AuthService llama afterAuth
    contract/
      contract-exception.ts        # errores con el formato del contrato
      contract-exception.filter.ts # responde con ese formato
      contract-validation.pipe.ts
      civil-date-time.ts           # fecha y hora civiles en la zona time_zone de la query
      map-app-error.ts             # AppError de la SDK a error del contrato; registra los 503 que produce
      describe-failure.ts          # texto del registro de un 503 o un 500, sin mensajes
    health/
      health.module.ts
      health.controller.ts
      health-response.dto.ts
    shared/
      cookies.ts             # lectura, atributos y borrado de cookies Auth0
      atempo-sdk.token.ts
      atempo-sdk.module.ts   # conecta el SDK global y el adaptador del directorio
      bearer.guard.ts        # Bearer no vacío o cookie atempo_access del origen web (admin y attendance)
    auth/
      auth.module.ts               # conecta IdentityProvider con Auth0IdentityProvider
      admin-directory.guard.ts     # identidad y alcance para el directorio persistente
      directory-authorization.ts
      auth.controller.ts           # elige web o Electron, escribe cookies y responde
      auth-api-docs.ts             # textos de OpenAPI de /auth
      web-origin.ts                # isWebOrigin y rejectForeignOrigin
      auth.service.ts              # casos de uso de Auth0; afterAuth tras login, register y me
      after-auth-result.ts         # resultado de afterAuth: persona o null; 503 solo CONFIGURATION/PERSISTENCE, y lo registra; VALIDATION → 400
      identity-provider.ts         # puerto IdentityProvider
      auth0-identity-provider.ts   # alta, tokens, renovación y revocación en Auth0
      auth0-config.ts              # variables AUTH0_* y tiempo máximo de 10 s
      auth0-token-verifier.ts      # firma, emisor, audiencia, exp, nbf, correo y email_verified del access token
      auth0-signing-keys.ts        # claves del JWKS, guardadas 5 minutos
      auth0-shapes.ts              # comprobación de la forma de JWT y JWKS
      web-session.dto.ts           # perfil web público
      web-session.service.ts       # allowlist web y perfil; login, alta, refresh y me de la web
      login-request.dto.ts
      login-response.dto.ts
      register-request.dto.ts
      register-response.dto.ts
      logout-request.dto.ts
      logout-response.dto.ts
      refresh-request.dto.ts
      refresh-response.dto.ts
      me-response.dto.ts
    organization/
      organization.module.ts
      organization.controller.ts
      organization.service.ts
      organization-dashboard.controller.ts # GET /organization/dashboard
      organization-dashboard.service.ts    # llama a la SDK y traduce los fallos a 503
      organization-dashboard-response.dto.ts
    person/
      person.module.ts
      person.controller.ts
      organization-people.controller.ts
      person.service.ts
    course/
      course.module.ts
      organization-courses.controller.ts
      organization-course-sessions.controller.ts
      organization-course-people.controller.ts
      organization-course-students.controller.ts
      student-scheduled-session.controller.ts # GET /students/me/next-scheduled-session
      student-scheduled-session.dto.ts
      course.service.ts
      patch-course.dto.ts
      planning.dto.ts
      planning.service.ts
    config/
      groq.config.ts         # única lectura de GROQ_API_KEY y GROQ_MODEL
      persistence.config.ts  # claves obligatorias en producción; ATEMPO_PERSISTENCE
    trends/
      trends.module.ts
      trends.controller.ts   # POST /trends
      trends.service.ts
      trend-request.dto.ts
      trend-response.dto.ts
    attendance/            # rutas de asistencia; se monta siempre
      attendance.module.ts
      attendance.service.ts  # adaptador de las operaciones del panel y del alumno a la SDK; roster con sdk.listRosterStudents
      sessions.controller.ts # /sessions del contrato API v1
      courses.controller.ts  # /courses/:courseId/students
      check-ins.controller.ts # POST /check-ins, valida el token contra Auth0
      student-attendances.controller.ts # GET /students/me/attendances, verifica la identidad del alumno
      student-notices.controller.ts # POST y GET /students/me/notices
      course-notices.controller.ts # GET /courses/:courseId/notices, para el profesor de la clase
      map-attendance-error.ts # errores de sesión y asistencia de la SDK a la respuesta del contrato
      class-template.ts      # plantilla de la clase de hoy (curso, horario, aula, profesor); sin roster
      mock-roster.token.ts   # token MOCK_ROSTER para el roster de ejemplo
      dto.ts
    mock-api/              # solo con API_MOCK=true fuera de producción
      mock-api.module.ts     # aporta el roster de ejemplo con MOCK_ROSTER
      sample-data.ts         # alumnos de ejemplo, códigos del QR y reexport de la plantilla para e2e
  test/
    health.e2e-spec.ts
    admin-planning.e2e-spec.ts
    student-scheduled-session.e2e-spec.ts
    mock-api.e2e-spec.ts
    mock-api-errors.e2e-spec.ts # errores del mock y límites de la llegada y la corrección
    teacher-session-persistence.e2e-spec.ts # reinicio, revisiones y fallos de SQLite
    student-notices.e2e-spec.ts # envío, consulta y acceso a los avisos
    support/
      auth0-token.ts                # tokens RS256 y JWKS de prueba de Auth0
      teacher-session-repository.ts # doble de persistencia del panel
      class-notice-repository.ts    # doble de persistencia de los avisos
    trends.e2e-spec.ts
    swagger.e2e-spec.ts
    auth.e2e-spec.ts
    auth-web.e2e-spec.ts
    auth-provider.e2e-spec.ts   # caché de claves del JWKS y 503 de Auth0
    organizations.e2e-spec.ts
    organization-dashboard.e2e-spec.ts
    courses.e2e-spec.ts
    failure-log.e2e-spec.ts
    jest-e2e.json
```

# Árbol de `desktop/`

```text
desktop/
  package.json
  pnpm-lock.yaml
  .npmrc
  electron.vite.config.ts # alias @web a ../web/src y una sola copia de React, Zustand y TanStack Router
  electron-builder.yml
  playwright.config.ts
  playwright.capture.config.ts # script de capturas de justificantes de la ficha, ignorado en test:visual
  eslint.config.mjs
  tsconfig.json
  tsconfig.node.json
  tsconfig.web.json       # compila también web/src/admin con los tipos del escritorio
  README.md
  src/
    main/
      index.ts
      database.ts       # abre atempo.sqlite con node:sqlite
      routerRequest.ts  # peticiones del cliente de la API al router, con el token
    preload/
      index.ts
      index.d.ts
      router.d.ts       # mensajes entre el cliente de la API y main
    renderer/
      index.html
      src/
        main.tsx          # crea el router con hash history
        routeTree.gen.ts  # generado por el plugin de TanStack Router
        routes/
          __root.tsx    # ruta raíz; si no hay ruta, el login
          index.tsx     # /, login Auth0 del alumno
          student/
            dashboard.tsx  # /student/dashboard
            next-class.tsx # /student/next-class, próxima clase
            scan.tsx       # /student/scan, registrar asistencia
            history.tsx    # /student/history, historial
            notice.tsx     # /student/notice, avisar de un retraso o una ausencia
          organization/
            dashboard.tsx  # /organization/dashboard, Resumen de la organización
          teacher/
            panel.tsx      # /teacher/panel, PanelScreen
          admin.tsx        # /admin, AdminDesktopLayout
          admin/           # las rutas de web/src/routes/admin, con los mismos nombres
            index.tsx      # /admin/, Inicio
            people.tsx     # /admin/people, Personas
            courses/       # /admin/courses/ y /admin/courses/$courseId
            sessions/      # /admin/sessions/$sessionId
            my-classes/    # /admin/my-classes/, su curso y su sesión
        admin/
          AdminDesktopLayout.tsx # cabecera de la administración con la sesión de Electron
          adminPages.tsx         # lee los parámetros de cada ruta y pinta la página de web/src/admin
        env.d.ts          # tipo de VITE_STUDENT_SITE_URL
        styles/
          app.css       # importa las hojas de atempo-ui y añade las clases del escritorio
        api/
          attendanceRules.ts # regla de puntual o tarde y llegada del propio alumno
          client.ts        # ApiClient: una función por endpoint y elección del transporte
          contract.ts      # tipos del contrato API v1
          fixtures.ts      # datos y casos del mock (--api-fixture)
          httpTransport.ts # transporte HTTP a través de main (--api-transport=http)
          isoTime.ts       # fechas ISO 8601 de los datos de ejemplo
          mockTransport.ts # mock en memoria con las reglas del contrato
        login/
          LoginScreen.tsx       # entrar, o elegir contraseña desde el enlace de una invitación
          loginStore.ts
          activateStore.ts      # contraseña nueva de una invitación
          invitations.ts        # invitaciones de ejemplo de profesor y alumno
          teacherAccounts.ts    # cuentas de profesor en memoria
          teacherDemoAccount.ts # cuenta pública de ejemplo del profesor
          adminDemoAccount.ts   # cuenta pública de ejemplo de la administración
          validateLogin.ts
          validateActivation.ts
          trimesterExample.ts
          weekExample.ts        # semana de ejemplo del panel de la invitación
        lang/
          languageStore.ts      # idioma elegido, idioma y región resueltos, <html lang>
          messages.ts           # textos de cada idioma y tipo TextKey
          useText.ts            # text() y useText(): huecos y plurales
          format.ts             # fechas, horas, números y calendario con Intl
          LanguagePicker.tsx    # Español, English; marca el idioma en uso
        locales/
          es.json               # textos en español, el original
          en.json               # textos en inglés
        navigation/
          BackButton.tsx        # volver a la pantalla anterior
          PagedListFooter.tsx   # rango y páginas de una lista, con los textos traducidos
          pageSize.ts           # 10 elementos por página
        panel/
          AccountMenu.tsx    # menú de la cuenta con Ajustes, «Cambiar contraseña» y «Cerrar sesión», abajo en la barra lateral
          AttendanceStatus.tsx
          CorrectionReasonDialog.tsx # diálogo provisional de una corrección, con motivo opcional
          DateFilter.tsx
          JustificationAccess.tsx
          MobileAttendance.tsx
          PanelScreen.tsx
          ConnectedStatsView.tsx   # Estadísticas con los datos del router
          ConnectedStudentFile.tsx # ficha del alumno con los datos del router
          courseStats.ts     # modelo de la tabla, la ficha y los reconocimientos
          courseStatsApi.ts  # lee sesiones, alumnos y asistencias del curso
          courseStatsStore.ts # curso elegido y datos cargados, en memoria
          CourseNotices.tsx  # avisos de la clase en Hoy
          courseNoticesApi.ts # consulta los avisos de la clase por IPC
          RecognitionAward.tsx
          RecognitionIcon.tsx
          SettingsView.tsx
          StatsView.tsx
          StatWell.tsx       # cifra con etiqueta de la ficha del alumno
          StudentHistory.tsx
          TrendsView.tsx     # sección Tendencias de Estadísticas
          StudentJustifications.tsx   # justificantes del alumno en su ficha, paginados
          sampleJustificationFile.ts  # descarga de justificante de ejemplo
          apiValues.ts     # valores del contrato a los de la pantalla
          avatar.tsx
          classCode.ts       # código y enlace del QR de cada periodo de 30 s
          markControl.tsx
          markCorrection.tsx # diálogo de un cambio con la lista cerrada, con motivo opcional
          marks.ts
          panelStore.ts
          riskHint.tsx
          roster.ts
          sessionQr.tsx      # QR real y código de 6 cifras
          settingsStore.ts
          studentSite.ts     # dirección del sitio del alumno que abre el QR
          trends.ts          # registros para POST /trends, alias «alumno N» (pseudonymizeInput, revealAliases) y validación de la respuesta
        organization/
          OrganizationDashboardScreen.tsx # elige entre ejemplo, router y aviso de acceso
          OrganizationDashboardStatus.tsx # carga, fallo con reintento y aviso de acceso
          organizationDashboardApi.ts     # consulta GET /organization/dashboard por IPC y valida el cuerpo
          organizationExample.ts
          useOrganizationDashboard.ts     # carga, descarte por sesión y reintento
        student/
          NoStudentSession.tsx # aviso cuando la sesión no es de un alumno con cuenta
          attendanceStatus.ts  # estado de asistencia y margen de tarde
          studentAccounts.ts   # cuentas de alumno en memoria y cuenta de la sesión
          studentExample.ts    # cuenta de ejemplo, clase de hoy y lecturas del QR
          dashboard/
            DashboardScreen.tsx
          next-class/
            NextClassScreen.tsx # detalle, vacío y reintento
            studentScheduledSessionApi.ts # consulta la próxima clase autenticada por IPC
          scan/
            ScanScreen.tsx     # lector simulado en la demo y enlace al portal en modo integrado
          history/
            HistoryScreen.tsx  # clases de la cuenta con hora y estado
            studentAttendancesApi.ts # consulta el historial autenticado por IPC
          notice/
            NoticeScreen.tsx   # formulario de aviso de retraso o ausencia
            studentNoticeApi.ts # envía el aviso por IPC
        session/
          sessionStore.ts  # perfil, correo y nombre en memoria, salir y ruta de su dashboard
        underConstruction/
          UnderConstructionScreen.tsx  # pantalla provisional con título
  tests/
    helpers/
      electron.ts          # arranque oculto y cierre auditado en macOS
      hidden-electron.cjs  # guardas antes de cargar el main construido
      hidden-preflight.cjs # comprobación de ventanas en fuente y build
      hidden-watchdog.cjs  # observador de primer plano y procesos propios
      routerStub.ts        # router HTTP sustituido y renderer compilado para las pruebas
      studentJustificationRows.ts # 25 justificantes de ejemplo para paginar
      interactiveStudentJustifications.ts # Vite para montar la lista con React
      interactive-student-justifications.html
      interactive-student-justifications-main.tsx
    hidden-electron.spec.ts # smoke del build real: entrada, navegación y captura
    login.spec.ts
    teacher-login.spec.ts # acceso con la cuenta pública del profesor
    teacher-account.spec.ts # activar invitaciones y salir
    teacher-corrections.spec.ts # cambios con la lista cerrada, con y sin motivo, registro y volver
    panel.spec.ts
    panel-api.spec.ts   # pestaña Hoy con el cliente mock: reglas y fixtures
    teacher-qr.spec.ts  # QR legible, código de 6 cifras, periodos del reloj, llegadas y dos temas a 390/1280 px
    course-stats.spec.ts # modelo de las estadísticas y datos que salen hacia Tendencias
    teacher-stats.spec.ts # Estadísticas conectada en Electron
    organization-dashboard.spec.ts
    organization-dashboard-router.spec.ts # el Resumen con datos del router: estados, cambio de cuenta, enlaces y textos
    dashboard.spec.ts
    navigation.spec.ts  # rutas, flags de arranque y dashboard de cada perfil
    student-notice.spec.ts # formulario de aviso del alumno
    teacher-notices.spec.ts # avisos de la clase en Hoy
    noticeRouterStub.ts   # router simulado de las pruebas Electron de avisos
    studentNoticeTestData.ts # datos de aviso de las pruebas de la web
    student.spec.ts     # acceso del alumno con la cuenta de ejemplo o una invitación, escaneo, historial y estado de asistencia; escaneo e historial en ambos temas a 390/1280 px (fuentes, espaciado y desbordamiento)
    visual-system.spec.ts  # paridad de Storybook y escritorio, temas y rutas
    trends.spec.ts      # seudonimización, parseTrends (CB-05), datos suficientes, buildTrendInput, detectTrends y la sección Tendencias con Electron oculto
    screenshots/        # evidencias del script de capturas de justificantes; no se versiona
    snapshots/
      login-empty.png
      login-errors.png
      login-alert.png
      login-narrow.png
      login-claro.png
      dashboard-empty.png
      panel-hoy.png
      panel-sesiones.png
      panel-estadisticas.png
      panel-ajustes.png
      panel-estadisticas-movil.png
      panel-claro.png
      panel-ficha.png
      dashboard-normal-atempo-oscuro-1280.png
      dashboard-normal-atempo-oscuro-390.png
      dashboard-normal-atempo-claro-1280.png
      dashboard-normal-atempo-claro-390.png
      navigation-organization-dashboard.png
      navigation-teacher-panel.png
      teacher-qr-oscuro-desktop.png
      teacher-qr-claro-desktop.png
      teacher-qr-oscuro-movil.png
      teacher-qr-claro-movil.png
      student-dashboard-390.png
      student-scan-390.png
      student-scan-confirmed-390.png
      student-history-empty-390.png
      student-history-390.png
  build/                # iconos de empaquetado de la plantilla
  resources/            # icono de la ventana en Linux
```
