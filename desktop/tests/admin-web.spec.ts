import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'
import type { ApiPerson } from '../../web/src/shared/apiPerson'
import adminEn from '../../web/src/admin/locales/en.json'
import adminEs from '../../web/src/admin/locales/es.json'
import { pageSize } from '../../web/src/shared/pageSize'
import { FakeAdminServer, routeAdminApi } from './adminApiFake'
import { activeStudentPerson } from './studentHistoryTestData'

const studentEmail = 'ada.lopez@clase.test'
const studentPerson = activeStudentPerson(studentEmail, 'Ada', 'López')

async function enterStudent(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByLabel('Correo', { exact: true }).fill(studentEmail)
  await page.getByLabel('Contraseña', { exact: true }).fill('auth0-password')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page).toHaveURL(/\/student\/dashboard/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
}

const adminEntry = (page: Page): Locator =>
  page.getByRole('heading', { level: 1, name: 'Administración', exact: true })

const adminNavigation = (page: Page): Locator =>
  page.getByRole('navigation', { name: 'Administración', exact: true })

const planningCoursesPath = '/organizations/org-neoland/courses?view=planning'
const planningCoursePath = (courseId: string): string =>
  `/organizations/org-neoland/courses/${courseId}?view=planning`
const courseSessionsPath = (courseId: string): string =>
  `/organizations/org-neoland/courses/${courseId}/sessions`

async function openBackgroundTab(context: BrowserContext): Promise<Page> {
  const tab = await context.newPage()
  await tab.addInitScript(() => {
    // Verifica cambios en segundo plano sin que el foco dispare una comprobación adicional.
    const stop = (event: Event): void => event.stopImmediatePropagation()
    window.addEventListener('focus', stop, true)
    document.addEventListener('visibilitychange', stop, true)
  })
  return tab
}

async function holdResponse(
  tab: Page,
  path: string,
  response: { status: number; json?: unknown }
): Promise<{ requested: Promise<void>; release: () => void; sent: Promise<void> }> {
  const requested = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const sent = Promise.withResolvers<void>()
  await tab.route(
    (url) => url.pathname + url.search === path,
    async (route) => {
      requested.resolve()
      try {
        await release.promise
        await route.fulfill(response)
      } finally {
        sent.resolve()
      }
    },
    { times: 1 }
  )
  return { requested: requested.promise, release: release.resolve, sent: sent.promise }
}

async function logInAdmin(
  page: Page,
  email = 'profesor@atempo.test',
  password = 'auth0-password'
): Promise<void> {
  await page.getByLabel('Correo', { exact: true }).fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
}

let api: FakeAdminServer

test.beforeEach(async ({ context }) => {
  api = new FakeAdminServer()
  await routeAdminApi(context, api)
  const sessionPerson = (email: string): ApiPerson | null =>
    email === studentEmail ? studentPerson : api.sessionPerson(email)
  let session: { email: string; profile: 'admin' | 'student' } | null = null
  await context.route(/\/api\/auth\/(login|me|refresh|logout)$/, async (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.endsWith('/login')) {
      const credentials = route.request().postDataJSON() as { email?: string; password?: string }
      const email = credentials.email?.trim().toLowerCase()
      const profile =
        email === 'profesor@atempo.test' ? 'admin' : email === studentEmail ? 'student' : null
      if (profile === null || credentials.password !== 'auth0-password') {
        await route.fulfill({ status: 401, json: { code: 'INVALID_CREDENTIALS' } })
        return
      }
      session = { email: email!, profile }
      await route.fulfill({
        status: 200,
        json: { ...session, person: sessionPerson(session.email) },
        headers: {
          'set-cookie':
            'atempo_access=test-access; Path=/; HttpOnly; SameSite=Lax, atempo_refresh=test-refresh; Path=/; HttpOnly; SameSite=Lax'
        }
      })
      return
    }
    if (pathname.endsWith('/me')) {
      const cookie = route.request().headers().cookie ?? ''
      const hasCookie = /(?:^|;\s*)atempo_access=test-access(?:;|$)/.test(cookie)
      await route.fulfill({
        status: hasCookie && session !== null ? 200 : 401,
        json:
          hasCookie && session !== null ? { ...session, person: sessionPerson(session.email) } : {}
      })
      return
    }
    if (pathname.endsWith('/refresh')) {
      await route.fulfill(
        session === null
          ? { status: 401, json: { code: 'INVALID_REFRESH_TOKEN' } }
          : { status: 200, json: {} }
      )
      return
    }
    session = null
    await route.fulfill({ status: 200, json: { success: true } })
  })
})

async function enterAdmin(page: Page): Promise<void> {
  await page.goto('/admin')
  await logInAdmin(page)
  await expect(adminNavigation(page)).toBeVisible()
}

async function adminNav(page: Page, name: string): Promise<void> {
  await adminNavigation(page).getByRole('link', { name, exact: true }).click()
}

let documentNumber = 0

// name es el nombre completo: la primera palabra va a Nombre y el resto a Apellidos.
async function invite(
  page: Page,
  name: string,
  email: string,
  role: 'teacher' | 'student',
  document?: string
): Promise<void> {
  const [firstName, ...lastNames] = name.split(' ')
  documentNumber += 1
  await adminNav(page, 'Personas')
  await page.getByRole('button', { name: 'Invitar persona', exact: true }).click()
  await page.getByLabel('Nombre', { exact: true }).fill(firstName)
  await page.getByLabel('Apellidos', { exact: true }).fill(lastNames.join(' '))
  await page
    .getByLabel('Documento de identidad', { exact: true })
    .fill(document ?? `Y${String(documentNumber).padStart(7, '0')}`)
  await page.getByLabel('Correo', { exact: true }).fill(email)
  await page.getByLabel('Rol', { exact: true }).selectOption(role)
  await page.getByRole('button', { name: 'Preparar invitación', exact: true }).click()
  await expect(page.getByRole('status')).toContainText(`Invitación preparada para ${name}`)
  await expect(page.getByRole('row').filter({ hasText: email })).toContainText(
    'Invitación pendiente'
  )
}

async function createCourse(
  page: Page,
  name: string,
  teacher: string,
  student: string
): Promise<void> {
  await adminNav(page, 'Cursos')
  await page.getByRole('button', { name: 'Crear curso', exact: true }).click()
  await page.getByLabel('Nombre del curso', { exact: true }).fill(name)
  const option = page
    .getByLabel('Profesor', { exact: true })
    .locator('option')
    .filter({ hasText: teacher })
  await page
    .getByLabel('Profesor', { exact: true })
    .selectOption((await option.getAttribute('value'))!)
  await page.getByRole('checkbox', { name: student }).check()
  await page.getByRole('button', { name: 'Guardar curso', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
}

test('invitation to course to session sends the expected API writes and shows the pending roster', async ({
  page
}) => {
  await enterAdmin(page)
  await invite(page, 'Elena Docente', 'elena@clase.test', 'teacher')
  await invite(page, 'Bruno Alumno', 'bruno@clase.test', 'student')
  await createCourse(page, 'Curso de prueba', 'Elena Docente', 'Bruno Alumno')
  await expect(
    page.getByText('Profesor: Elena Docente · Invitación pendiente', { exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Alumnos matriculados · 1', exact: true })
  ).toBeVisible()
  await page.getByRole('button', { name: 'Programar sesión', exact: true }).click()
  await page.getByLabel('Fecha', { exact: true }).fill('2026-11-21')
  await page.getByLabel('Hora de inicio', { exact: true }).fill('09:00')
  await page.getByLabel('Hora de fin', { exact: true }).fill('09:00')
  await page.getByLabel('Aula', { exact: true }).fill('Aula nueva')
  await page.getByRole('button', { name: 'Guardar sesión', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('posterior')
  await page.getByLabel('Hora de fin', { exact: true }).fill('11:00')
  await page.getByRole('button', { name: 'Guardar sesión', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/sessions\/session-/)
  await expect(
    page.getByRole('heading', { name: 'Listado de alumnos · 1', exact: true })
  ).toBeVisible()
  await expect(page.getByRole('row')).toHaveCount(2)
  const row = page.getByRole('row').filter({ hasText: 'Bruno Alumno' })
  await expect(row).toContainText('Invitación pendiente')
  await expect(row.getByRole('cell', { name: 'Pendiente', exact: true })).toBeVisible()
  await expect(page.getByText('Aula nueva', { exact: true })).toBeVisible()
  await expect(page.locator('dd').filter({ hasText: 'Elena Docente' })).toHaveText(
    'Elena Docente · Invitación pendiente'
  )
  await page.screenshot({
    path: test.info().outputPath('admin-session-roster.png'),
    fullPage: true
  })
  await page.getByRole('link', { name: 'Volver al curso', exact: true }).click()
  await expect(
    page.getByRole('table', { name: 'Sesiones del curso' }).getByRole('row')
  ).toHaveCount(2)
  await expect(page.getByRole('row').filter({ hasText: 'Aula nueva' })).toContainText('Programada')
  expect(api.requests.filter(({ method }) => method !== 'GET')).toMatchObject([
    { method: 'POST', path: '/organizations/org-neoland/people' },
    { method: 'POST', path: '/organizations/org-neoland/people' },
    {
      method: 'POST',
      path: '/organizations/org-neoland/courses?view=planning',
      body: { name: 'Curso de prueba', teacher_id: 'person-5', student_ids: ['person-6'] }
    },
    {
      method: 'POST',
      path: '/organizations/org-neoland/courses/course-1/sessions',
      body: { date: '2026-11-21', starts_at: '09:00', ends_at: '11:00', room: 'Aula nueva' }
    }
  ])
})

test('validates and cancels course and session forms', async ({ page }) => {
  await enterAdmin(page)
  await adminNav(page, 'Cursos')
  await page.getByRole('button', { name: 'Crear curso', exact: true }).click()
  await page.getByRole('button', { name: 'Guardar curso', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('nombre del curso')
  await page.getByLabel('Nombre del curso', { exact: true }).fill('Sin profesor')
  await page.getByRole('button', { name: 'Guardar curso', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('profesor')
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page.getByRole('row')).toHaveCount(3)
  await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
  await page.getByRole('button', { name: 'Programar sesión', exact: true }).click()
  await page.getByRole('button', { name: 'Guardar sesión', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('fecha')
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(
    page.getByRole('table', { name: 'Sesiones del curso' }).getByRole('row')
  ).toHaveCount(2)
})

test('dual-role admin sees only assigned classes in the reused read-only view', async ({
  page
}) => {
  await enterAdmin(page)
  await createCourse(page, 'Mi curso nuevo', 'Ventura', 'Ana López')
  await adminNav(page, 'Mis clases')
  await expect(page.getByRole('link', { name: 'AI Engineering', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Mi curso nuevo', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Diseño UX/UI', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Crear curso', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Programar sesión', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Editar|Eliminar/ })).toHaveCount(0)
  await page.getByRole('table', { name: 'Sesiones del curso' }).getByRole('link').click()
  await expect(
    page.getByRole('heading', { name: 'Listado de alumnos · 2', exact: true })
  ).toBeVisible()
  await expect(page.getByRole('button', { name: /Guardar|Programar/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Editar|Eliminar/ })).toHaveCount(0)
  await adminNav(page, 'Mis clases')
  await page.getByRole('link', { name: 'Volver a administración', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Hola, Ventura')
})

test('deep links require admin login and reject another teacher course/session in Mis clases', async ({
  page
}) => {
  const protectedRoutes = [
    ['/admin/my-classes/course-design', 'Curso no disponible'],
    ['/admin/my-classes/course-web/session-design', 'Sesión no disponible'],
    ['/admin/my-classes/course-design/session-design', 'Sesión no disponible']
  ] as const
  await page.goto(protectedRoutes[0][0])
  await expect(page.getByLabel('Correo', { exact: true })).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  await logInAdmin(page)
  await expect(adminNavigation(page)).toBeVisible()
  for (const [path, heading] of protectedRoutes) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
  }
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(adminEntry(page)).toBeVisible()
  await page.goto('/admin/my-classes/course-design')
  await expect(page.getByLabel('Correo', { exact: true })).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
})

for (const width of [390, 1280]) {
  for (const theme of ['atempo-oscuro', 'atempo-claro']) {
    test(`admin forms and tables fit ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript((name) => localStorage.setItem('atempo-student-theme', name), theme)
      await enterAdmin(page)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await page.screenshot({
        path: test.info().outputPath(`admin-home-${theme}-${width}.png`),
        fullPage: true
      })
      for (const name of ['Inicio', 'Personas', 'Cursos', 'Mis clases']) {
        await adminNav(page, name)
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
          )
        ).toBe(true)
      }
      await adminNav(page, 'Personas')
      await page.getByRole('button', { name: 'Invitar persona', exact: true }).click()
      await page.getByLabel('Nombre', { exact: true }).fill('Nombre de teclado')
      await page.keyboard.press('Tab')
      await expect(page.getByLabel('Apellidos', { exact: true })).toBeFocused()
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
        )
      ).toBe(true)
      await page.screenshot({
        path: test.info().outputPath(`admin-people-${theme}-${width}.png`),
        fullPage: true
      })
      await adminNav(page, 'Cursos')
      await page.getByRole('button', { name: 'Crear curso', exact: true }).click()
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
        )
      ).toBe(true)
      await page.screenshot({
        path: test.info().outputPath(`admin-course-${theme}-${width}.png`),
        fullPage: true
      })
    })
  }
}

test('validates and cancels invitations without adding people', async ({ page }) => {
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  await expect(page.getByRole('row')).toHaveCount(5)
  await page.getByRole('button', { name: 'Invitar persona', exact: true }).click()
  await expect(page.getByRole('table')).toHaveCount(0)
  for (const label of [
    'Nombre',
    'Apellidos',
    'Documento de identidad',
    'Correo',
    'Fecha de nacimiento (opcional)',
    'Teléfono (opcional)',
    'Rol'
  ]) {
    await expect(page.getByLabel(label, { exact: true })).toBeVisible()
  }
  await expect(page.getByRole('form').getByRole('switch')).toHaveCount(0)
  await expect(page.getByLabel('Nombre', { exact: true })).toBeFocused()
  const submit = page.getByRole('button', { name: 'Preparar invitación', exact: true })
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('nombre')
  await page.getByLabel('Nombre', { exact: true }).fill('Nombre')
  await page.getByLabel('Apellidos', { exact: true }).fill('Nuevo')
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('DNI, NIE o pasaporte')
  await page.getByLabel('Documento de identidad', { exact: true }).fill('34.567.890-v')
  await page.getByLabel('Correo', { exact: true }).fill('nuevo@clase.test')
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('Ya existe una persona con ese documento')
  await page.getByLabel('Documento de identidad', { exact: true }).fill('Z1234567')
  await page.getByLabel('Correo', { exact: true }).fill(' ANA@NEOLAND.EXAMPLE ')
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('Ya existe una persona con ese correo')
  await page.getByLabel('Correo', { exact: true }).fill('nuevo@clase.test')
  await page.getByLabel('Teléfono (opcional)', { exact: true }).fill('600-111')
  await submit.click()
  await expect(page.getByRole('alert')).toContainText('teléfono')
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page.getByRole('form', { name: 'Invitar persona' })).toHaveCount(0)
  await expect(page.getByRole('row')).toHaveCount(5)
})

test('invites a person with every field and shows their document in the table', async ({
  page
}) => {
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  await page.getByRole('button', { name: 'Invitar persona', exact: true }).click()
  await page.getByLabel('Nombre', { exact: true }).fill('Carla')
  await page.getByLabel('Apellidos', { exact: true }).fill('Pérez Soto')
  await page.getByLabel('Documento de identidad', { exact: true }).fill(' 76.543.210-f ')
  await page.getByLabel('Correo', { exact: true }).fill('CARLA@clase.test')
  await page.getByLabel('Fecha de nacimiento (opcional)', { exact: true }).fill('2002-03-14')
  await page.getByLabel('Teléfono (opcional)', { exact: true }).fill('+34 611 222 333')
  await page.getByRole('button', { name: 'Preparar invitación', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Invitación preparada para Carla Pérez Soto')
  const row = page.getByRole('row').filter({ hasText: 'carla@clase.test' })
  await expect(row).toContainText('Carla Pérez Soto')
  await expect(row).toContainText('76543210F')
  await expect(row).toContainText('Invitación pendiente')
  await row.getByRole('button', { name: 'Editar Carla Pérez Soto', exact: true }).click()
  await expect(page.getByRole('table')).toHaveCount(0)
  await expect(page.getByLabel('Fecha de nacimiento (opcional)', { exact: true })).toHaveValue(
    '2002-03-14'
  )
  await expect(page.getByLabel('Teléfono (opcional)', { exact: true })).toHaveValue(
    '+34 611 222 333'
  )
})

async function expectPeople(page: Page, names: string[]): Promise<void> {
  const nameCells = page.getByRole('table').locator('tbody tr td:first-child')
  await expect(nameCells).toHaveCount(names.length)
  await expect(nameCells).toContainText(names)
}

async function inviteStudents(page: Page, count: number): Promise<string[]> {
  const names = Array.from({ length: count }, (_, index) => `Alumno Prueba${index + 1}`)
  for (const [index, name] of names.entries()) {
    // Documento fijo: la captura no depende de cuántas pruebas invitaron antes.
    await invite(page, name, `prueba${index + 1}@clase.test`, 'student', `Y900000${index + 1}`)
  }
  return names
}

test('filters people by name ignoring case and accents', async ({ page }) => {
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  await page.getByLabel('Nombre', { exact: true }).fill('  LUCIA ')
  await expectPeople(page, ['Lucía García'])
})

test('filters people by role', async ({ page }) => {
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  await page.getByLabel('Rol', { exact: true }).selectOption({ label: 'Alumno' })
  await expectPeople(page, ['Ana López', 'Luis Martín'])
  await page.getByLabel('Rol', { exact: true }).selectOption({ label: 'Profesor' })
  await expectPeople(page, ['Ventura Rodríguez', 'Lucía García'])
})

test('filters people by course and combines filters', async ({ page }) => {
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  await page.getByLabel('Curso', { exact: true }).selectOption({ label: 'Diseño UX/UI' })
  await expectPeople(page, ['Lucía García', 'Ana López'])
  await page.getByLabel('Rol', { exact: true }).selectOption({ label: 'Alumno' })
  await expectPeople(page, ['Ana López'])
})

test('fits the people table at 1280 px with pending invitations', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await enterAdmin(page)
  await inviteStudents(page, 2)
  const table = page.getByRole('table')
  await expect(table.locator('tbody tr')).toHaveCount(6)
  expect(
    await table.evaluate((element) => {
      const card = element.parentElement!
      return card.scrollWidth <= card.clientWidth
    })
  ).toBe(true)
})

test('keeps filters after closing a form', async ({ page }) => {
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  await page.getByLabel('Curso', { exact: true }).selectOption({ label: 'Diseño UX/UI' })
  await page.getByLabel('Rol', { exact: true }).selectOption({ label: 'Alumno' })
  await expectPeople(page, ['Ana López'])

  await page.getByRole('button', { name: 'Editar Ana López', exact: true }).click()
  await expect(page.getByRole('table')).toHaveCount(0)
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page.getByLabel('Rol', { exact: true })).toHaveValue('student')
  await expect(page.getByLabel('Curso', { exact: true })).toHaveValue('course-design')
  await expectPeople(page, ['Ana López'])
})

test('shows a clear empty state when nobody matches', async ({ page }) => {
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  await page.getByLabel('Nombre', { exact: true }).fill('nadie se llama así')
  await expect(page.getByRole('table')).toHaveCount(0)
  await expect(page.getByText('Nadie coincide con los filtros.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Quitar filtros', exact: true }).click()
  await expect(page.getByLabel('Nombre', { exact: true })).toHaveValue('')
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(4)
})

test('admin logout ends the server session and protects student routes', async ({ page }) => {
  await enterAdmin(page)
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(adminEntry(page)).toBeVisible()
  await page.goto('/student/dashboard')
  await expect(page).toHaveURL(/\/$/)
})

for (const heldRequest of ['identity', 'administrative read'] as const) {
  test(`another tab ignores a pending ${heldRequest} after logout and adopts the new login`, async ({
    context,
    page
  }) => {
    await enterAdmin(page)
    const background = await openBackgroundTab(context)
    const sessionPath = courseSessionsPath('course-web')
    const held = await (heldRequest === 'identity'
      ? holdResponse(background, '/api/auth/me', {
          status: 200,
          json: {
            email: 'profesor@atempo.test',
            profile: 'admin',
            person: api.sessionPerson('profesor@atempo.test')
          }
        })
      : holdResponse(background, `/api${sessionPath}`, api.handle('GET', sessionPath)))
    try {
      await background.goto('/admin/courses')
      await held.requested
      await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
      await expect(adminEntry(background)).toBeVisible()
      await enterStudent(page)
      await expect(background).toHaveURL(/\/student\/dashboard$/)
      await expect(background.getByRole('heading', { level: 1 })).toContainText('Ada')
    } finally {
      held.release()
    }
    await held.sent
    await expect(background.getByRole('heading', { level: 1 })).toContainText('Ada')
    await expect(adminNavigation(background)).toHaveCount(0)
    await expect(background.getByText('AI Engineering', { exact: true })).toHaveCount(0)
  })
}

test('another tab hides old administration before rechecking identity and discards a pending edit', async ({
  context,
  page
}) => {
  await enterAdmin(page)
  const background = await openBackgroundTab(context)
  await background.goto('/admin/courses/course-web')
  await expect(background.getByRole('heading', { level: 1 })).toHaveText('AI Engineering')
  await background.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await background.getByLabel('Nombre del curso', { exact: true }).fill('Escritura anterior')
  const heldEdit = await holdResponse(background, `/api${planningCoursePath('course-web')}`, {
    status: 200,
    json: { ...api.courses[0], name: 'Escritura anterior', version: 2 }
  })
  const heldIdentity = await holdResponse(background, '/api/auth/me', { status: 503 })
  try {
    await background.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
    await heldEdit.requested
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
    await heldIdentity.requested
    await expect(adminNavigation(background)).toHaveCount(0)
    await expect(background.getByText('Neoland', { exact: true })).toHaveCount(0)
    await expect(background.getByLabel('Nombre del curso', { exact: true })).toHaveCount(0)
  } finally {
    heldIdentity.release()
    heldEdit.release()
  }
  await Promise.all([heldIdentity.sent, heldEdit.sent])
  await expect(background.getByRole('alert')).toHaveText('No se pudo comprobar la sesión.')
  await expect(adminNavigation(background)).toHaveCount(0)
  await background.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(adminEntry(background)).toBeVisible()
  await expect(adminNavigation(background)).toHaveCount(0)
  await expect(background.getByText('Escritura anterior', { exact: true })).toHaveCount(0)
})

test.describe('browser session cookies', () => {
  const adminEmail = 'profesor@atempo.test'
  let refreshStarted: PromiseWithResolvers<void>
  let releaseRefresh: PromiseWithResolvers<void>
  let expiredIdentityReads: number
  let loginAccessCookies: (string | undefined)[]

  function accessHeader(value: string): Record<string, string> {
    return { 'set-cookie': `atempo_access=${value}; Path=/; HttpOnly; SameSite=Lax` }
  }

  test.beforeEach(async ({ context }) => {
    refreshStarted = Promise.withResolvers<void>()
    releaseRefresh = Promise.withResolvers<void>()
    expiredIdentityReads = 0
    loginAccessCookies = []
    await context.route(/\/api\/auth\/(login|me|refresh)$/, async (route) => {
      const request = route.request()
      const cookies = new Map(
        (request.headers().cookie ?? '')
          .split('; ')
          .map((cookie) => cookie.split('=', 2) as [string, string])
      )
      const access = cookies.get('atempo_access')
      const pathname = new URL(request.url()).pathname
      if (pathname.endsWith('/login')) {
        expect(request.postDataJSON()).toMatchObject({ email: studentEmail })
        loginAccessCookies.push(access)
        await route.fulfill({
          status: 200,
          headers: accessHeader('student-access'),
          json: { email: studentEmail, profile: 'student', person: studentPerson }
        })
        return
      }
      if (pathname.endsWith('/refresh')) {
        if (cookies.get('atempo_refresh') !== 'admin-refresh') {
          await route.fulfill({ status: 401, json: {} })
          return
        }
        refreshStarted.resolve()
        await releaseRefresh.promise
        await route.fulfill({
          status: 200,
          headers: accessHeader('renewed-admin-access'),
          json: {}
        })
        return
      }
      if (access === 'admin-access' || access === 'renewed-admin-access') {
        await route.fulfill({
          status: 200,
          json: { email: adminEmail, profile: 'admin', person: api.sessionPerson(adminEmail) }
        })
      } else if (access === 'student-access') {
        await route.fulfill({
          status: 200,
          json: { email: studentEmail, profile: 'student', person: studentPerson }
        })
      } else {
        if (access === 'expired-admin-access') expiredIdentityReads += 1
        await route.fulfill({ status: 401, json: { code: 'INVALID_TOKEN' } })
      }
    })
  })

  async function setAdminCookies(
    context: BrowserContext,
    url: string,
    access: string
  ): Promise<void> {
    await context.addCookies([
      { url, name: 'atempo_access', value: access, httpOnly: true, sameSite: 'Lax' },
      { url, name: 'atempo_refresh', value: 'admin-refresh', httpOnly: true, sameSite: 'Lax' }
    ])
  }

  test('a login in another tab waits for a pending cookie refresh and keeps the new identity', async ({
    context,
    page,
    baseURL
  }) => {
    const loginTab = await openBackgroundTab(context)
    await loginTab.goto('/')
    await expect(loginTab.getByLabel('Correo', { exact: true })).toBeVisible()
    await setAdminCookies(context, baseURL!, 'admin-access')
    await page.goto('/admin/courses')
    const oldCourse = page.getByRole('link', { name: 'AI Engineering', exact: true })
    await expect(oldCourse).toBeVisible()

    await setAdminCookies(context, baseURL!, 'expired-admin-access')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    try {
      await refreshStarted.promise
      await logInAdmin(loginTab, studentEmail)
      // Espera a que el navegador haya encolado el acceso a las cookies, con el refresh aún retenido.
      await expect
        .poll(() =>
          loginTab.evaluate(async () => {
            const { held, pending } = await navigator.locks.query()
            return pending?.some((request) => held?.some((lock) => lock.name === request.name))
          })
        )
        .toBe(true)
      expect(loginAccessCookies).toEqual([])
      await expect(oldCourse).toBeVisible()
    } finally {
      releaseRefresh.resolve()
    }

    // El login recoge la cookie renovada por el navegador y después la sustituye por la cuenta nueva.
    await expect(loginTab).toHaveURL(/\/student\/dashboard$/)
    await expect(page).toHaveURL(/\/student\/dashboard$/)
    expect(loginAccessCookies).toEqual(['renewed-admin-access'])
    expect(await context.cookies(baseURL!)).toContainEqual(
      expect.objectContaining({ name: 'atempo_access', value: 'student-access', httpOnly: true })
    )
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
    await expect(oldCourse).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
  })

  test('an expired access cookie is rechecked and renewed to recover the same administration', async ({
    context,
    page,
    baseURL
  }) => {
    await setAdminCookies(context, baseURL!, 'expired-admin-access')
    releaseRefresh.resolve()
    await page.goto('/admin/courses')
    await expect(page.getByRole('link', { name: 'AI Engineering', exact: true })).toBeVisible()
    expect(expiredIdentityReads).toBe(2)
    expect(await context.cookies(baseURL!)).toContainEqual(
      expect.objectContaining({
        name: 'atempo_access',
        value: 'renewed-admin-access',
        httpOnly: true
      })
    )
  })
})

test('reload recovers a course, its teacher and students, and a scheduled session from the API', async ({
  page
}) => {
  await enterAdmin(page)
  await invite(page, 'Temporal Prueba', 'temporal@clase.test', 'student')
  await createCourse(page, 'Curso persistente', 'Ventura', 'Temporal Prueba')
  await page.getByRole('button', { name: 'Programar sesión', exact: true }).click()
  await page.getByLabel('Fecha', { exact: true }).fill('2026-11-21')
  await page.getByLabel('Hora de inicio', { exact: true }).fill('09:30')
  await page.getByLabel('Hora de fin', { exact: true }).fill('11:30')
  await page.getByLabel('Aula', { exact: true }).fill('Aula persistente')
  await page.getByRole('button', { name: 'Guardar sesión', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/sessions\/session-1$/)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Curso persistente')
  await expect(page.locator('dd').filter({ hasText: 'Ventura Rodríguez' })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Temporal Prueba' })).toBeVisible()
  await expect(
    page.getByText('21 de noviembre de 2026 · 09:30–11:30', { exact: true })
  ).toBeVisible()
  await expect(page.getByText('Aula persistente', { exact: true })).toBeVisible()
})

test('a failed course write keeps the confirmed course and allows a retry', async ({ page }) => {
  await enterAdmin(page)
  await adminNav(page, 'Cursos')
  await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await page.getByLabel('Nombre del curso', { exact: true }).fill('Curso reintentado')
  api.nextFailure = { status: 503, message: 'Servicio no disponible' }
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByLabel('Nombre del curso', { exact: true })).toHaveValue(
    'Curso reintentado'
  )
  expect(api.courses.find((course) => course.id === 'course-web')?.name).toBe('AI Engineering')

  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Curso reintentado')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Curso reintentado')
})

test('a stale course form sends its opening version and keeps the unsaved changes on conflict', async ({
  context,
  page
}) => {
  await openSeedCourse(page)
  const second = await context.newPage()
  await second.goto('/admin/courses/course-web')
  for (const tab of [page, second]) {
    await tab.getByRole('button', { name: 'Editar curso', exact: true }).click()
    await expect(tab.getByLabel('Nombre del curso', { exact: true })).toHaveValue('AI Engineering')
  }

  await page.getByLabel('Nombre del curso', { exact: true }).fill('Nombre confirmado')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nombre confirmado')

  const student = second.getByRole('checkbox', { name: 'Ana López', exact: true })
  await student.uncheck()
  await second.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(second.getByRole('alert')).toContainText(/cierra el formulario.*versión actual/i)
  await expect(student).not.toBeChecked()
  await expect(second.getByLabel('Nombre del curso', { exact: true })).toHaveValue('AI Engineering')
  expect(
    api.requests.filter(
      ({ method, path }) => method === 'PATCH' && path === planningCoursePath('course-web')
    )
  ).toEqual([
    {
      method: 'PATCH',
      path: planningCoursePath('course-web'),
      body: { version: 1, name: 'Nombre confirmado' }
    },
    {
      method: 'PATCH',
      path: planningCoursePath('course-web'),
      body: { version: 1, student_ids: ['person-student-luis'] }
    }
  ])
  expect(api.courses.find(({ id }) => id === 'course-web')).toMatchObject({
    name: 'Nombre confirmado',
    student_ids: ['person-student-ana', 'person-student-luis'],
    version: 2
  })

  await second.reload()
  await expect(second.getByRole('heading', { level: 1 })).toHaveText('Nombre confirmado')
  await second.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await expect(student).toBeChecked()
})

test('a lost course creation response can be confirmed with the same UUID and payload', async ({
  page
}) => {
  await enterAdmin(page)
  await adminNav(page, 'Cursos')
  await page.getByRole('button', { name: 'Crear curso', exact: true }).click()
  const courseName = 'Curso con confirmación pendiente'
  await page.getByLabel('Nombre del curso', { exact: true }).fill(courseName)
  await page.getByLabel('Profesor', { exact: true }).selectOption('person-admin')
  await page.getByRole('checkbox', { name: 'Ana López', exact: true }).check()

  await page.route(
    (url) => url.pathname + url.search === `/api${planningCoursesPath}`,
    async (route) => {
      const request = route.request()
      const saved = api.handle(
        request.method(),
        planningCoursesPath,
        request.postDataJSON(),
        request.headers()['idempotency-key']
      )
      expect(saved.status).toBe(201)
      await route.abort('failed')
    },
    { times: 1 }
  )

  const submit = page.getByRole('button', { name: 'Guardar curso', exact: true })
  await submit.click()
  await expect(page.getByRole('alert')).toContainText(/confirmar el alta/i)
  await expect(page.getByLabel('Nombre del curso', { exact: true })).toHaveValue(courseName)
  const committed = api.courses.filter(({ name }) => name === courseName)
  expect(committed).toHaveLength(1)

  await submit.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(courseName)
  expect(new URL(page.url()).pathname).toBe(`/admin/courses/${committed[0].id}`)
  expect(api.courses.filter(({ name }) => name === courseName)).toHaveLength(1)
  const writes = (): typeof api.requests =>
    api.requests.filter(({ method, path }) => method === 'POST' && path === planningCoursesPath)
  expect(writes()).toHaveLength(2)
  expect(writes()[0]).toMatchObject({
    idempotencyKey: expect.stringMatching(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i),
    body: { name: courseName, teacher_id: 'person-admin', student_ids: ['person-student-ana'] }
  })
  expect(writes()[1]).toEqual(writes()[0])

  await createCourse(page, courseName, 'Ventura', 'Ana López')
  expect(writes()).toHaveLength(3)
  expect(writes()[2].idempotencyKey).not.toBe(writes()[0].idempotencyKey)
  expect(writes()[2].body).toEqual(writes()[0].body)
  expect(api.courses.filter(({ name }) => name === courseName)).toHaveLength(2)
})

test('a validation response to a course retry lets the administrator correct the same form', async ({
  page
}) => {
  const name = 'Curso recuperado después del rechazo'
  const writes: { body: unknown; key: string }[] = []
  const originalTeacher = api.people.find(({ id }) => id === 'person-teacher')!
  await enterAdmin(page)
  await adminNav(page, 'Cursos')
  await page.getByRole('button', { name: 'Crear curso', exact: true }).click()
  const nameField = page.getByLabel('Nombre del curso', { exact: true })
  const teacherField = page.getByLabel('Profesor', { exact: true })
  const student = page.getByRole('checkbox', { name: 'Ana López', exact: true })
  await nameField.fill(name)
  await teacherField.selectOption(originalTeacher.id)
  await student.check()

  await page.route(
    (url) => url.pathname + url.search === `/api${planningCoursesPath}`,
    async (route) => {
      const request = route.request()
      if (request.method() !== 'POST') return route.fallback()
      const body = request.postDataJSON() as { teacher_id: string }
      writes.push({ body, key: request.headers()['idempotency-key'] })
      if (writes.length === 1) return route.abort('failed')
      if (body.teacher_id === originalTeacher.id && !originalTeacher.roles.includes('teacher')) {
        return route.fulfill({
          status: 400,
          json: { code: 'VALIDATION', message: 'El profesor ya no puede impartir el curso.' }
        })
      }
      return route.fallback()
    }
  )

  const save = page.getByRole('button', { name: 'Guardar curso', exact: true })
  await save.click()
  await expect(page.getByRole('alert')).toContainText(/confirmar el alta/i)
  await expect(teacherField).toBeDisabled()
  await expect(nameField).toBeDisabled()
  await expect(student).toBeDisabled()
  expect(api.courses.filter((course) => course.name === name)).toHaveLength(0)
  originalTeacher.roles = ['student']

  const rejected = page.waitForResponse(
    (response) => response.url().endsWith(planningCoursesPath) && response.status() === 400
  )
  await save.click()
  expect(await (await rejected).json()).toMatchObject({ code: 'VALIDATION' })
  await expect(nameField).toBeEnabled()
  await expect(nameField).toHaveValue(name)
  await expect(teacherField).toHaveValue(originalTeacher.id)
  await expect(student).toBeChecked()
  expect(writes[1]).toEqual(writes[0])

  await teacherField.selectOption('person-admin')
  await save.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
  expect(writes).toHaveLength(3)
  expect(writes[2].key).toMatch(/^[\da-f-]{36}$/i)
  expect(writes[2].key).not.toBe(writes[0].key)
  expect(writes[2].body).toEqual({
    name,
    teacher_id: 'person-admin',
    student_ids: ['person-student-ana']
  })
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
  expect(api.courses.filter((course) => course.name === name)).toHaveLength(1)
})

test('a course editor can remove historical enrollments that are ineligible or missing', async ({
  page
}) => {
  const formerStudent = api.people.find(({ id }) => id === 'person-student-luis')!
  formerStudent.roles = ['teacher']
  const course = api.courses.find(({ id }) => id === 'course-web')!
  const missingStudentId = 'person-no-longer-in-directory'
  course.student_ids.push(missingStudentId)

  await enterAdmin(page)
  await page.goto('/admin/courses/course-web')
  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  const eligible = page.getByRole('checkbox', { name: 'Ana López', exact: true })
  const ineligible = page.getByRole('checkbox', { name: /Luis Martín.*Matrícula no elegible/ })
  const missing = page.getByRole('checkbox', {
    name: /person-no-longer-in-directory.*Matrícula no elegible/
  })
  for (const student of [eligible, ineligible, missing]) await expect(student).toBeChecked()
  await ineligible.click()
  await missing.click()
  await expect(ineligible).toHaveCount(0)
  await expect(missing).toHaveCount(0)
  await page.getByLabel('Nombre del curso', { exact: true }).fill('Curso con matrícula corregida')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Curso con matrícula corregida')
  expect(api.courses.find(({ id }) => id === course.id)?.student_ids).toEqual([
    'person-student-ana'
  ])

  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Curso con matrícula corregida')
  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await expect(eligible).toBeChecked()
  await expect(
    page
      .getByRole('group', { name: 'Alumnos', exact: true })
      .getByRole('checkbox', { name: /Luis Martín|person-no-longer-in-directory/ })
  ).toHaveCount(0)
})

test('concurrent directory 401 responses share one renewal and each retry once', async ({
  page
}) => {
  await page.goto('/admin')
  await expect(adminEntry(page)).toBeVisible()
  const paths = ['/api/organizations/org-neoland', '/api/organizations/org-neoland/people']
  const attempts = new Map(paths.map((path) => [path, 0]))
  await page.route(
    (url) => attempts.has(url.pathname),
    async (route) => {
      const path = new URL(route.request().url()).pathname
      const count = attempts.get(path)! + 1
      attempts.set(path, count)
      if (count === 1) return route.fulfill({ status: 401, json: { code: 'INVALID_TOKEN' } })
      return route.fallback()
    }
  )
  const release = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  let renewals = 0
  await page.route('**/api/auth/refresh', async (route) => {
    renewals += 1
    started.resolve()
    await release.promise
    await route.fulfill({ status: 200, json: {} })
  })
  const rejected = paths.map((path) =>
    page.waitForResponse((response) => {
      return new URL(response.url()).pathname === path && response.status() === 401
    })
  )
  try {
    await logInAdmin(page)
    await Promise.all([...rejected, started.promise])
    expect(renewals).toBe(1)
    expect([...attempts.values()]).toEqual([1, 1])
  } finally {
    release.resolve()
  }
  await expect(page.getByText('Neoland', { exact: true })).toBeVisible()
  await adminNav(page, 'Personas')
  await expect(page.getByText('Ana López', { exact: true })).toBeVisible()
  expect([...attempts.values()]).toEqual([2, 2])
  expect(renewals).toBe(1)
})

test('temporary cookie renewal failure preserves the course and its open form', async ({
  page
}) => {
  await enterAdmin(page)
  await page.goto('/admin/courses/course-web')
  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  const name = page.getByLabel('Nombre del curso', { exact: true })
  const save = page.getByRole('button', { name: 'Guardar cambios', exact: true })
  const path = planningCoursePath('course-web')
  const edits = (): number =>
    api.requests.filter((request) => request.method === 'PATCH' && request.path === path).length
  let renewals = 0
  await page.route('**/api/auth/refresh', async (route) => {
    renewals += 1
    if (renewals === 1) return route.fulfill({ status: 503, json: { code: 'UNAVAILABLE' } })
    return route.fallback()
  })
  await name.fill('Curso con renovación temporal')
  api.nextFailure = { status: 401, message: 'El acceso ha caducado.' }
  await save.click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(name).toHaveValue('Curso con renovación temporal')
  await expect(adminNavigation(page)).toBeVisible()
  expect(api.courses.find((course) => course.id === 'course-web')?.name).toBe('AI Engineering')
  expect(edits()).toBe(1)
  expect(renewals).toBe(1)

  api.nextFailure = { status: 401, message: 'El acceso ha caducado.' }
  await save.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Curso con renovación temporal')
  await expect(page.getByRole('cell', { name: 'Aula 1', exact: true })).toBeVisible()
  expect(edits()).toBe(3)
  expect(renewals).toBe(2)
})

test('an expired session during a course write clears the admin view and opens login', async ({
  page
}) => {
  await enterAdmin(page)
  await adminNav(page, 'Cursos')
  await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await page.getByLabel('Nombre del curso', { exact: true }).fill('Curso sin guardar')
  await page.route('**/api/auth/refresh', (route) =>
    route.fulfill({ status: 401, json: { code: 'INVALID_REFRESH_TOKEN' } })
  )
  api.nextFailure = { status: 401, message: 'La sesión no es válida o ha caducado.' }
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(adminEntry(page)).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Administración', exact: true })).toHaveCount(0)
  expect(api.courses.find((course) => course.id === 'course-web')?.name).toBe('AI Engineering')
})

test('preserves student login, shared theme switch and logout', async ({ page }) => {
  await enterStudent(page)
  const theme = page.getByRole('switch', { name: 'Tema oscuro' })
  await expect(theme).toHaveAttribute('aria-checked', 'true')
  await theme.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'atempo-claro')
  await theme.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'atempo-oscuro')
  await page.getByLabel('Cuenta', { exact: true }).click()
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.goto('/student/history')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
})

test('edits a person with prefilled fields, cancels changes and confirms deletion', async ({
  page
}) => {
  await enterAdmin(page)
  await invite(page, 'Persona temporal', 'persona@clase.test', 'student')
  await page.getByRole('button', { name: 'Editar Persona temporal', exact: true }).click()
  await expect(page.getByLabel('Nombre', { exact: true })).toHaveValue('Persona')
  await expect(page.getByLabel('Apellidos', { exact: true })).toHaveValue('temporal')
  await expect(page.getByLabel('Correo', { exact: true })).toHaveValue('persona@clase.test')
  await expect(page.getByLabel('Rol', { exact: true })).toHaveValue('student')
  await page.getByLabel('Nombre', { exact: true }).fill('Sin guardar')
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'persona@clase.test' })).toContainText(
    'Persona temporal'
  )
  await page.getByRole('button', { name: 'Editar Persona temporal', exact: true }).click()
  await page.getByLabel('Apellidos', { exact: true }).fill('editada')
  await page.getByLabel('Correo', { exact: true }).fill(' ANA@NEOLAND.EXAMPLE ')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Ya existe')
  await page.getByLabel('Correo', { exact: true }).fill('editada@clase.test')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'editada@clase.test' })).toContainText(
    'Persona editada'
  )
  await page.getByRole('button', { name: 'Eliminar Persona editada', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Eliminar persona', exact: true })
  await expect(dialog).toContainText('Persona editada')
  await expect(dialog.getByRole('button', { name: 'Cancelar', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('row').filter({ hasText: 'editada@clase.test' })).toBeVisible()
  await page.getByRole('button', { name: 'Eliminar Persona editada', exact: true }).click()
  await dialog.getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('row').filter({ hasText: 'editada@clase.test' })).toHaveCount(0)
  const edited = api.requests.filter((request) => request.method === 'PATCH')
  expect(edited).toHaveLength(1)
  expect(api.requests.at(-1)).toMatchObject({ method: 'DELETE', path: edited[0].path })
  expect(api.people.some((person) => person.email === 'editada@clase.test')).toBe(false)
})

test('nobody else can be made admin and the admin cannot delete their own account', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  const current = page.getByRole('row').filter({ hasText: 'profesor@atempo.test' })
  const warning = current.getByText('No puedes eliminar tu propia cuenta.')
  await expect(warning).toBeVisible()
  await expect(warning).toHaveCSS('white-space', 'normal')
  await expect(current.getByRole('button', { name: /Eliminar/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Invitar persona' }).click()
  const role = page.getByLabel('Rol', { exact: true })
  for (const value of ['student', 'teacher']) {
    await role.selectOption(value)
    await expect(page.getByRole('form').getByRole('switch')).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await page.getByRole('button', { name: 'Editar Lucía García', exact: true }).click()
  await expect(page.getByRole('form').getByRole('switch')).toHaveCount(0)
  await expect(page.getByLabel('Rol', { exact: true })).toHaveValue('teacher')
})

test('the admin decides whether they also teach from their own account', async ({ page }) => {
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  await page.getByRole('button', { name: 'Editar Ventura Rodríguez', exact: true }).click()
  await expect(page.getByLabel('Rol', { exact: true })).toHaveCount(0)
  const teaches = page.getByRole('switch', { name: 'También soy profesor' })
  await expect(teaches).toBeChecked()
  await teaches.uncheck()
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Reasigna tus cursos')
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await adminNav(page, 'Cursos')
  await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await page.getByLabel('Profesor', { exact: true }).selectOption('person-teacher')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('AI Engineering')
  await adminNav(page, 'Personas')
  await page.getByRole('button', { name: 'Editar Ventura Rodríguez', exact: true }).click()
  await page.getByLabel('Nombre', { exact: true }).fill('Ventura José')
  await teaches.uncheck()
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  const row = page.getByRole('row').filter({ hasText: 'profesor@atempo.test' })
  await expect(row).toContainText('Ventura José Rodríguez')
  await expect(row.getByRole('cell', { name: 'Administrador', exact: true })).toBeVisible()
  expect(api.requests.at(-1)).toMatchObject({
    method: 'PATCH',
    path: '/people/person-admin',
    body: { first_name: 'Ventura José', roles: ['organization_admin'] }
  })
  await adminNav(page, 'Cursos')
  await page.getByRole('button', { name: 'Crear curso', exact: true }).click()
  await expect(
    page.getByLabel('Profesor', { exact: true }).getByRole('option', { name: /Ventura/ })
  ).toHaveCount(0)
})

test('student deletion cleans enrolments and an assigned teacher requires course reassignment', async ({
  page
}) => {
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  await expect(
    page.getByRole('button', { name: 'Eliminar Ventura Rodríguez', exact: true })
  ).toHaveCount(0)
  await page.getByRole('button', { name: 'Eliminar Ana López', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Eliminar persona', exact: true })
  await expect(dialog).toContainText('2 cursos')
  await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'ana@neoland.example' })).toBeVisible()
  await page.getByRole('button', { name: 'Eliminar Ana López', exact: true }).click()
  await dialog.getByRole('button', { name: 'Eliminar', exact: true }).click()
  await adminNav(page, 'Cursos')
  await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'Alumnos matriculados · 1', exact: true })
  ).toBeVisible()
  await page.getByRole('table', { name: 'Sesiones del curso' }).getByRole('link').click()
  await expect(page.getByRole('row').filter({ hasText: 'Ana López' })).toHaveCount(0)
  await adminNav(page, 'Personas')
  await page.getByRole('button', { name: 'Eliminar Lucía García', exact: true }).click()
  await dialog.getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Reasigna')
  await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await adminNav(page, 'Cursos')
  await page.getByRole('link', { name: 'Diseño UX/UI', exact: true }).click()
  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await expect(page.getByLabel('Nombre del curso', { exact: true })).toHaveValue('Diseño UX/UI')
  await page.getByLabel('Profesor', { exact: true }).selectOption('person-admin')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('form', { name: 'Editar curso' })).toHaveCount(0)
  expect(api.requests.at(-1)).toEqual({
    method: 'PATCH',
    path: planningCoursePath('course-design'),
    body: { version: 2, teacher_id: 'person-admin' }
  })
  await adminNav(page, 'Personas')
  await page.getByRole('button', { name: 'Eliminar Lucía García', exact: true }).click()
  await dialog.getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'lucia@neoland.example' })).toHaveCount(0)
})

test('course edits update its session roster and course deletion removes its sessions', async ({
  page
}) => {
  await enterAdmin(page)
  await adminNav(page, 'Cursos')
  await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
  const originalCoursePath = new URL(page.url()).pathname
  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await expect(page.getByLabel('Profesor', { exact: true })).toHaveValue('person-admin')
  await expect(page.getByRole('checkbox', { name: 'Ana López', exact: true })).toBeChecked()
  await page.getByLabel('Nombre del curso', { exact: true }).fill('Cambio cancelado')
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('AI Engineering')
  await page.getByRole('button', { name: 'Editar curso', exact: true }).click()
  await page.getByLabel('Nombre del curso', { exact: true }).fill('Curso editado')
  await page.getByLabel('Profesor', { exact: true }).selectOption('person-teacher')
  await page.getByRole('checkbox', { name: 'Ana López', exact: true }).uncheck()
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`${originalCoursePath}$`))
  await page.reload()
  await page.getByRole('table', { name: 'Sesiones del curso' }).getByRole('link').click()
  const originalSessionPath = new URL(page.url()).pathname
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Curso editado')
  await expect(page.locator('dd').filter({ hasText: 'Lucía García' })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Ana López' })).toHaveCount(0)
  await expect(page.getByRole('row').filter({ hasText: 'Luis Martín' })).toBeVisible()
  await page.getByRole('link', { name: 'Volver al curso', exact: true }).click()
  await page.getByRole('button', { name: 'Eliminar curso', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Eliminar curso', exact: true })
  await expect(dialog).toContainText('1 sesión programada')
  await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Curso editado')
  await page.getByRole('button', { name: 'Eliminar curso', exact: true }).click()
  await dialog.getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/courses\/?$/)
  await page.reload()
  await expect(page.getByRole('link', { name: 'Diseño UX/UI', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Curso editado', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'Diseño UX/UI', exact: true }).click()
  await expect(
    page.getByRole('table', { name: 'Sesiones del curso' }).getByRole('row')
  ).toHaveCount(2)
  await adminNav(page, 'Cursos')
  await page.getByRole('button', { name: 'Crear curso', exact: true }).click()
  await page.getByLabel('Nombre del curso', { exact: true }).fill('Después del borrado')
  await page.getByLabel('Profesor', { exact: true }).selectOption('person-admin')
  await page.getByRole('button', { name: 'Guardar curso', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Después del borrado')
  expect(new URL(page.url()).pathname).not.toBe(originalCoursePath)
  await page.goto(originalCoursePath)
  await expect(
    page.getByRole('heading', { name: 'Curso no disponible', exact: true })
  ).toBeVisible()
  await page.goto(originalSessionPath)
  await expect(
    page.getByRole('heading', { name: 'Sesión no disponible', exact: true })
  ).toBeVisible()
})

test('session editing is prefilled and validated; deleting it preserves its course', async ({
  page
}) => {
  await enterAdmin(page)
  await adminNav(page, 'Cursos')
  await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
  await page.getByRole('table', { name: 'Sesiones del curso' }).getByRole('link').click()
  const originalPath = new URL(page.url()).pathname
  await page.getByRole('button', { name: 'Editar sesión', exact: true }).click()
  await expect(page.getByLabel('Fecha', { exact: true })).toHaveValue('2026-11-19')
  await expect(page.getByLabel('Aula', { exact: true })).toHaveValue('Aula 1')
  await page.getByLabel('Aula', { exact: true }).fill('Sin guardar')
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page.getByText('Aula 1', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Editar sesión', exact: true }).click()
  await page.getByLabel('Fecha', { exact: true }).fill('2026-12-01')
  await page.getByLabel('Hora de inicio', { exact: true }).fill('12:00')
  await page.getByLabel('Hora de fin', { exact: true }).fill('11:00')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('posterior')
  await page.getByLabel('Hora de fin', { exact: true }).fill('13:30')
  await page.getByLabel('Aula', { exact: true }).fill('Aula editada')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`${originalPath}$`))
  await expect(page.getByText('Aula editada', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Aula editada', { exact: true })).toBeVisible()
  await expect(
    page.getByText('1 de diciembre de 2026 · 12:00–13:30', { exact: true })
  ).toBeVisible()
  await page.getByRole('button', { name: 'Eliminar sesión', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Eliminar sesión', exact: true })
  await expect(dialog).toContainText('AI Engineering')
  await expect(dialog).toContainText('1 de diciembre de 2026')
  await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await page.getByRole('button', { name: 'Eliminar sesión', exact: true }).click()
  await dialog.getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/courses\/course-web$/)
  await page.reload()
  await expect(
    page.getByText('Todavía no hay sesiones programadas.', { exact: true })
  ).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('AI Engineering')
})

test('a delayed edit cannot restore a session deleted from its course', async ({ page }) => {
  await openSeedCourse(page)
  const sessionLink = page.getByRole('table', { name: 'Sesiones del curso' }).getByRole('link')
  await sessionLink.click()
  await page.getByRole('button', { name: 'Editar sesión', exact: true }).click()
  const path = `${courseSessionsPath('course-web')}/session-web`
  const committed = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route(`**/api${path}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    const response = api.handle('PATCH', path, route.request().postDataJSON())
    expect(response.status).toBe(200)
    committed.resolve()
    await release.promise
    await route.fulfill(response)
  })
  const empty = page.getByText('Todavía no hay sesiones programadas.', { exact: true })
  try {
    await page.getByLabel('Aula', { exact: true }).fill('Edición retenida')
    await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
    await committed.promise
    await adminNav(page, 'Cursos')
    await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
    await sessionLink.click()
    await page.getByRole('button', { name: 'Eliminar sesión', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Eliminar', exact: true }).click()
    await expect(empty).toBeVisible()
    await page.evaluate(() => {
      const readJson = Response.prototype.json
      Response.prototype.json = async function (this: Response): Promise<unknown> {
        const value = await readJson.call(this)
        if (this.url.endsWith('/sessions/session-web') && value?.room === 'Edición retenida') {
          setTimeout(() => {
            document.documentElement.dataset.editDelivered = 'true'
          }, 0)
          Response.prototype.json = readJson
        }
        return value
      }
    })
    release.resolve()
    await expect(page.locator('html')).toHaveAttribute('data-edit-delivered', 'true')
    await expect(empty).toBeVisible()
    await expect(sessionLink).toHaveCount(0)
    await page.reload()
    await expect(empty).toBeVisible()
  } finally {
    release.resolve()
  }
})

test('a stale scheduled session sends its original version and keeps the unsaved fields', async ({
  page,
  context
}) => {
  const scheduledSessionPath = '/admin/sessions/session-web'
  const patchPath = `${courseSessionsPath('course-web')}/session-web`
  await enterAdmin(page)
  const second = await openBackgroundTab(context)
  for (const tab of [page, second]) {
    await tab.goto(scheduledSessionPath)
    await tab.getByRole('button', { name: 'Editar sesión', exact: true }).click()
    await expect(tab.getByLabel('Aula', { exact: true })).toHaveValue('Aula 1')
  }

  await page.getByLabel('Aula', { exact: true }).fill('Aula confirmada')
  const saved = page.waitForResponse((response) => response.url().endsWith(patchPath))
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  expect(await (await saved).json()).toMatchObject({ room: 'Aula confirmada', version: 2 })
  await expect(page.getByText('Aula confirmada', { exact: true })).toBeVisible()

  const start = second.getByLabel('Hora de inicio', { exact: true })
  await start.fill('10:30')
  const conflicted = second.waitForResponse((response) => response.url().endsWith(patchPath))
  await second.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  const response = await conflicted
  expect(response.status()).toBe(409)
  expect(await response.json()).toMatchObject({ code: 'SCHEDULED_SESSION_VERSION_CONFLICT' })
  await expect(second.getByRole('alert')).toContainText(/cierra el formulario.*versión actual/i)
  await expect(start).toHaveValue('10:30')
  await expect(second.getByLabel('Aula', { exact: true })).toHaveValue('Aula 1')
  expect(
    api.requests.filter(({ method, path }) => method === 'PATCH' && path === patchPath)
  ).toMatchObject([
    { body: { starts_at: '09:00', room: 'Aula confirmada', version: 1 } },
    { body: { starts_at: '10:30', room: 'Aula 1', version: 1 } }
  ])

  await second.reload()
  await expect(second.getByText('Aula confirmada', { exact: true })).toBeVisible()
  await second.getByRole('button', { name: 'Editar sesión', exact: true }).click()
  await expect(start).toHaveValue('09:00')
})

for (const theme of ['atempo-oscuro', 'atempo-claro']) {
  test(`editing and deletion dialogs fit mobile with keyboard cancellation in ${theme}`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript((name) => localStorage.setItem('atempo-student-theme', name), theme)
    await enterAdmin(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await adminNav(page, 'Personas')
    await page.getByRole('button', { name: 'Editar Ana López', exact: true }).click()
    await expect(page.getByLabel('Nombre', { exact: true })).toBeFocused()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
      )
    ).toBe(true)
    await page.screenshot({
      path: test.info().outputPath(`admin-edit-person-${theme}-390.png`),
      fullPage: true
    })
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
    await page.getByRole('button', { name: 'Eliminar Ana López', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Eliminar persona', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveCSS('opacity', '1')
    await expect(dialog.locator('.modal-box')).toHaveCSS('opacity', '1')
    const box = await dialog.locator('.modal-box').boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
    await expect(dialog.getByRole('button', { name: 'Cancelar', exact: true })).toBeFocused()
    await page.screenshot({
      path: test.info().outputPath(`admin-delete-person-${theme}-390.png`),
      fullPage: true,
      animations: 'disabled'
    })
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: 'Eliminar', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('row').filter({ hasText: 'ana@neoland.example' })).toBeVisible()
  })
}

async function openWeeklyForm(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Programar sesión', exact: true }).click()
  await page.getByRole('radio', { name: 'Semanal', exact: true }).check()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByLabel('Fecha inicial', { exact: true }).fill('2026-11-02')
  await page.getByLabel('Fecha final (incluida)', { exact: true }).fill('2026-11-11')
  await page
    .getByRole('group', { name: 'Días de la semana', exact: true })
    .getByRole('checkbox', { name: 'Lunes', exact: true })
    .check()
  await page.getByRole('checkbox', { name: 'Miércoles', exact: true }).check()
  await page.getByLabel('Hora de inicio', { exact: true }).fill('09:00')
  await page.getByLabel('Hora de fin', { exact: true }).fill('11:00')
  await page.getByLabel('Aula', { exact: true }).fill('Aula semanal')
}

async function openSeedCourse(page: Page): Promise<void> {
  await enterAdmin(page)
  await adminNav(page, 'Cursos')
  await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
}

test('weekly preview creates four independent sessions and returns to course for individual CRUD', async ({
  page
}) => {
  await openSeedCourse(page)
  await openWeeklyForm(page)
  const preview = page.getByRole('region', { name: 'Vista previa', exact: true })
  await expect(preview).toContainText('4 coincidencias · 4 por crear · 0 ya existentes')
  await preview.getByText('Ver fechas', { exact: true }).click()
  await expect(preview.getByRole('listitem')).toHaveText([
    '2 de noviembre de 2026',
    '4 de noviembre de 2026',
    '9 de noviembre de 2026',
    '11 de noviembre de 2026'
  ])
  await page.getByRole('button', { name: 'Guardar sesiones', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/courses\/course-web$/)
  await expect(page.getByRole('form', { name: 'Programar sesión' })).toHaveCount(0)
  await expect(page.getByRole('status')).toHaveText(
    '4 sesiones creadas de 4 coincidencias. 0 ya existentes omitidas.'
  )
  await page.reload()
  const table = page.getByRole('table', { name: 'Sesiones del curso' })
  await expect(table.getByRole('row')).toHaveCount(6)
  const links = await table
    .getByRole('link')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('href')))
  expect(new Set(links).size).toBe(5)
  await table.getByRole('link', { name: '2 de noviembre de 2026', exact: true }).click()
  const occurrencePath = new URL(page.url()).pathname
  await page.getByRole('button', { name: 'Editar sesión', exact: true }).click()
  await expect(page.getByLabel('Fecha', { exact: true })).toHaveValue('2026-11-02')
  await expect(page.getByRole('radio', { name: 'Semanal', exact: true })).toHaveCount(0)
  await page.getByLabel('Aula', { exact: true }).fill('Solo esta ocurrencia')
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
  expect(new URL(page.url()).pathname).toBe(occurrencePath)
  await page.getByRole('link', { name: 'Volver al curso', exact: true }).click()
  await expect(table.getByRole('row').filter({ hasText: 'Solo esta ocurrencia' })).toHaveCount(1)
  await expect(table.getByRole('row').filter({ hasText: 'Aula semanal' })).toHaveCount(3)
  await table.getByRole('link', { name: '4 de noviembre de 2026', exact: true }).click()
  await page.getByRole('button', { name: 'Eliminar sesión', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/courses\/course-web$/)
  await page.reload()
  await expect(table.getByRole('row')).toHaveCount(5)
  await expect(table.getByRole('row').filter({ hasText: 'Solo esta ocurrencia' })).toHaveCount(1)
  await expect(
    table.getByRole('link', { name: '4 de noviembre de 2026', exact: true })
  ).toHaveCount(0)
  await expect(
    table.getByRole('link', { name: '9 de noviembre de 2026', exact: true })
  ).toBeVisible()
  await expect(
    table.getByRole('link', { name: '11 de noviembre de 2026', exact: true })
  ).toBeVisible()
})

test('weekly UI omits exact duplicates in other rooms and repeated submission creates nothing', async ({
  page
}) => {
  await openSeedCourse(page)
  await page.getByRole('button', { name: 'Programar sesión', exact: true }).click()
  await expect(page.getByRole('radio', { name: 'Una sesión', exact: true })).toBeChecked()
  await page.getByLabel('Fecha', { exact: true }).fill('2026-11-02')
  await page.getByLabel('Hora de fin', { exact: true }).fill('11:00')
  await page.getByLabel('Aula', { exact: true }).fill('Aula original')
  await page.getByRole('button', { name: 'Guardar sesión', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/sessions\//)
  await page.getByRole('link', { name: 'Volver al curso', exact: true }).click()
  await openWeeklyForm(page)
  await expect(page.getByRole('region', { name: 'Vista previa' })).toContainText(
    '4 coincidencias · 3 por crear · 1 ya existente'
  )
  await page.getByRole('button', { name: 'Guardar sesiones', exact: true }).click()
  await expect(page.getByRole('status')).toContainText(
    '3 sesiones creadas de 4 coincidencias. 1 ya existente omitida.'
  )
  const table = page.getByRole('table', { name: 'Sesiones del curso' })
  await expect(table.getByRole('row')).toHaveCount(6)
  await expect(table.getByRole('row').filter({ hasText: 'Aula original' })).toHaveCount(1)
  const before = await table.innerText()
  await openWeeklyForm(page)
  await expect(page.getByRole('region', { name: 'Vista previa' })).toContainText(
    '4 coincidencias · 0 por crear · 4 ya existentes'
  )
  for (let submission = 0; submission < 2; submission++) {
    await page.getByRole('button', { name: 'Guardar sesiones', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('Nada nuevo: las 4 sesiones ya existen.')
    expect(await table.innerText()).toBe(before)
  }
})

test('weekly form errors are correctable and cancel preserves existing sessions', async ({
  page
}) => {
  await openSeedCourse(page)
  const table = page.getByRole('table', { name: 'Sesiones del curso' })
  const before = await table.innerText()
  await page.getByRole('button', { name: 'Programar sesión', exact: true }).click()
  await page.getByRole('radio', { name: 'Semanal', exact: true }).check()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: 'Guardar sesiones', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('fechas válidas')
  await page.getByLabel('Fecha inicial', { exact: true }).fill('2026-11-02')
  await page.getByLabel('Fecha final (incluida)', { exact: true }).fill('2026-11-11')
  await page.getByRole('button', { name: 'Guardar sesiones', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('día de la semana')
  await page.getByRole('checkbox', { name: 'Lunes', exact: true }).check()
  await page.getByLabel('Aula', { exact: true }).fill('Temporal')
  await page.getByLabel('Hora de fin', { exact: true }).fill('09:00')
  await page.getByRole('button', { name: 'Guardar sesiones', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('posterior')
  expect(await table.innerText()).toBe(before)
  await page.getByLabel('Hora de fin', { exact: true }).fill('11:00')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Vista previa' })).toContainText('2 por crear')
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page.getByRole('form', { name: 'Programar sesión' })).toHaveCount(0)
  expect(await table.innerText()).toBe(before)
})

for (const width of [390, 1280]) {
  for (const theme of ['atempo-oscuro', 'atempo-claro']) {
    test(`weekly form fits ${width}px in ${theme} with keyboard selection and cancellation`, async ({
      page
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript((name) => localStorage.setItem('atempo-student-theme', name), theme)
      await openSeedCourse(page)
      await openWeeklyForm(page)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const group = page.getByRole('group', { name: 'Días de la semana', exact: true })
      await expect(group.getByRole('checkbox')).toHaveCount(7)
      await group.getByRole('checkbox', { name: 'Lunes', exact: true }).focus()
      await page.keyboard.press('Space')
      await expect(group.getByRole('checkbox', { name: 'Lunes', exact: true })).not.toBeChecked()
      await page.keyboard.press('Space')
      await page.keyboard.press('Tab')
      await expect(group.getByRole('checkbox', { name: 'Martes', exact: true })).toBeFocused()
      await expect(page.getByRole('region', { name: 'Vista previa' })).toContainText(
        '4 coincidencias'
      )
      await page.getByText('Ver fechas', { exact: true }).click()
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
        )
      ).toBe(true)
      await page.evaluate(async () => {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
      })
      await page.screenshot({
        path: testInfo.outputPath(`weekly-${theme}-${width}.png`),
        fullPage: true,
        animations: 'disabled'
      })
      await page.getByRole('button', { name: 'Cancelar', exact: true }).focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('form', { name: 'Programar sesión' })).toHaveCount(0)
      await expect(
        page.getByRole('table', { name: 'Sesiones del curso' }).getByRole('row')
      ).toHaveCount(2)
    })
  }
}

test('rejects a wrong password with the same message for any email', async ({ page }) => {
  await page.goto('/admin')
  for (const email of ['profesor@atempo.test', 'nadie@neoland.example']) {
    await logInAdmin(page, email, 'otra-clave')
    await expect(page.getByRole('alert')).toHaveText(
      'El correo o la contraseña no son correctos. Revísalos y prueba otra vez.'
    )
  }
  await expect(page.getByRole('navigation', { name: 'Administración', exact: true })).toHaveCount(0)
})

test.describe('organization sign-up', () => {
  type RegistrationFailure = { status: number; json?: unknown; body?: string } | 'network'
  let registrationFailure: RegistrationFailure | null
  let registrations: string[]
  let registrationKeys: (string | null)[]
  let signedUp: string | null

  // Va después del router de auth de arriba, así que estas rutas tienen prioridad.
  test.beforeEach(async ({ context }) => {
    registrationFailure = null
    registrations = []
    registrationKeys = []
    signedUp = null
    await context.route('**/api/auth/signup-capabilities', (route) =>
      route.fulfill({ status: 200, json: { recoveryProof: true } })
    )
    await context.route(/\/api\/auth\/(register|me)$/, async (route) => {
      const pathname = new URL(route.request().url()).pathname
      if (pathname.endsWith('/register')) {
        const { email } = route.request().postDataJSON() as { email: string }
        registrations.push(email)
        registrationKeys.push(await route.request().headerValue('idempotency-key'))
        if (registrationFailure === 'network') {
          await route.abort()
          return
        }
        if (registrationFailure !== null) {
          await route.fulfill(registrationFailure)
          return
        }
        if (api.sessionPerson(email) !== null) {
          await route.fulfill({ status: 409, json: { code: 'USER_EXISTS' } })
          return
        }
        signedUp = email
        await route.fulfill({
          status: 201,
          json: { email, profile: 'admin', person: null },
          headers: {
            'set-cookie': 'atempo_access=test-access; Path=/; HttpOnly; SameSite=Lax',
            'x-signup-recovery-proof': 'valid-test-proof'
          }
        })
        return
      }
      const cookie = route.request().headers().cookie ?? ''
      if (signedUp === null || !/(?:^|;\s*)atempo_access=test-access(?:;|$)/.test(cookie)) {
        await route.fulfill({ status: 401, json: { code: 'INVALID_TOKEN' } })
        return
      }
      const person = api.sessionPerson(signedUp)
      await route.fulfill(
        person === null
          ? { status: 401, json: { code: 'INVALID_CREDENTIALS' } }
          : { status: 200, json: { email: signedUp, profile: 'admin', person } }
      )
    })
  })

  async function openSignUp(page: Page, text = adminEs.signUp): Promise<void> {
    await page.goto('/admin')
    await page.getByRole('button', { name: text.submit, exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: text.title })).toBeVisible()
  }

  const documentField = (page: Page, text = adminEs.signUp): Locator =>
    page.getByLabel(text.document, { exact: true })

  async function fillSignUp(
    page: Page,
    fields: Partial<Record<'organization' | 'document' | 'email', string>> = {},
    text = adminEs.signUp
  ): Promise<void> {
    await page
      .getByLabel(text.organizationName, { exact: true })
      .fill(fields.organization ?? 'Escuela Nueva')
    await documentField(page, text).fill(fields.document ?? 'b-12.345.678')
    await page.getByLabel(text.firstName, { exact: true }).fill('Nora')
    await page.getByLabel(text.lastName, { exact: true }).fill('Vidal')
    await page.getByLabel(text.email, { exact: true }).fill(fields.email ?? 'nora@escuela.example')
    await page.getByLabel(text.password, { exact: true }).fill('texto-visible')
  }

  const submit = (page: Page, text = adminEs.signUp): Promise<void> =>
    page.getByRole('button', { name: text.submit, exact: true }).click()

  test('rejects a malformed email without calling the router', async ({ page }) => {
    await openSignUp(page)
    await fillSignUp(page)
    for (const email of ['ana@gmail', 'ana@gmail.c', 'ana@@gmail.com', 'ana@gmail..com']) {
      await page.getByLabel('Correo', { exact: true }).fill(email)
      await submit(page)
      await expect(page.getByText('Escribe un correo válido.', { exact: true })).toBeVisible()
    }
    expect(registrations).toEqual([])
    expect(api.requests).toEqual([])
  })

  test('accepts a CIF, a NIF, a NIE or a passport as the document', async ({ page }) => {
    await openSignUp(page)
    await fillSignUp(page, { email: 'mal@escrito' })
    for (const document of ['B12345678', '12345678Z', 'X1234567L', 'PAB123456', 'b-12.345.678']) {
      await documentField(page).fill(document)
      await submit(page)
      await expect(page.getByText('Escribe un correo válido.', { exact: true })).toBeVisible()
      await expect(page.getByText('Escribe un CIF, NIF, NIE o pasaporte válido.')).toHaveCount(0)
    }
    await documentField(page).fill('B-1')
    await submit(page)
    await expect(
      page.getByText('Escribe un CIF, NIF, NIE o pasaporte válido.', { exact: true })
    ).toBeVisible()
  })

  test('a valid sign-up enters the administration of the new organization', async ({ page }) => {
    await openSignUp(page)
    await fillSignUp(page)
    await submit(page)
    await expect(
      page.getByRole('navigation', { name: 'Administración', exact: true })
    ).toBeVisible()
    await expect(page.getByText('Escuela Nueva', { exact: true })).toBeVisible()
    expect(registrations).toEqual(['nora@escuela.example'])
    expect(api.requests[0]).toEqual({
      method: 'POST',
      path: '/organizations',
      idempotencyKey: expect.any(String),
      body: {
        name: 'Escuela Nueva',
        tax_id: 'B12345678',
        first_name: 'Nora',
        last_name: 'Vidal',
        identification_document: 'B12345678',
        email: 'nora@escuela.example'
      }
    })
    await adminNav(page, 'Personas')
    await expect(page.getByRole('row')).toHaveCount(2)
    await expect(page.getByText('nora@escuela.example', { exact: true })).toBeVisible()
  })

  for (const route of ['/admin', '/admin/people']) {
    test(`another tab signing up preserves edits and local validation on ${route}`, async ({
      context,
      page
    }) => {
      const anotherTab = await context.newPage()
      await page.goto(route)
      await page.getByRole('button', { name: adminEs.signUp.submit, exact: true }).click()
      await fillSignUp(page, { email: 'not-an-email' })
      await submit(page)
      await expect(page.getByText('Escribe un correo válido.', { exact: true })).toBeVisible()
      await openSignUp(anotherTab)
      await fillSignUp(anotherTab, {
        email: 'other@escuela.example',
        organization: 'Otra Escuela',
        document: 'X1234567L'
      })
      const verified = page.waitForEvent('requestfinished', async (request) => {
        if (new URL(request.url()).pathname !== '/api/auth/me') return false
        return (await request.response())?.status() === 200
      })
      await submit(anotherTab)
      await verified
      await expect(page.getByLabel(adminEs.signUp.email, { exact: true })).toHaveValue(
        'not-an-email'
      )
      await expect(page.getByLabel(adminEs.signUp.organizationName, { exact: true })).toHaveValue(
        'Escuela Nueva'
      )
      await expect(page.getByText('Escribe un correo válido.', { exact: true })).toBeVisible()
      await anotherTab.close()
    })
  }

  test('another tab completing its sign-up preserves a pending sign-up and its retry key', async ({
    context,
    page
  }) => {
    const anotherTab = await context.newPage()
    const firstEmail = 'primera@escuela.example'
    const secondEmail = 'segunda@escuela.example'
    const recoverable = adminEs.signUp.errors.connection

    await openSignUp(page)
    await fillSignUp(page, { email: firstEmail })
    await openSignUp(anotherTab)
    await fillSignUp(anotherTab, {
      email: secondEmail,
      organization: 'Otra Escuela',
      document: 'X1234567L'
    })

    registrationFailure = 'network'
    for (const tab of [page, anotherTab]) {
      await submit(tab)
      await expect(tab.getByRole('alert')).toHaveText(recoverable)
    }

    const [firstKey, secondKey] = registrationKeys
    const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    expect(firstKey).toMatch(uuidV4)
    expect(secondKey).toMatch(uuidV4)
    expect(secondKey).not.toBe(firstKey)

    registrationFailure = null
    const otherSession = page.waitForEvent('requestfinished', async (request) => {
      if (new URL(request.url()).pathname !== '/api/auth/me') return false
      return (await request.response())?.status() === 200
    })
    await submit(anotherTab)
    await expect(adminNavigation(anotherTab)).toBeVisible()
    await expect(anotherTab.getByText('Otra Escuela', { exact: true })).toBeVisible()
    await otherSession
    await expect(page.getByLabel(adminEs.signUp.email, { exact: true })).toHaveValue(firstEmail)
    await expect(page.getByRole('alert')).toHaveText(recoverable)

    await submit(page)
    await expect(adminNavigation(page)).toBeVisible()
    await expect(page.getByText('Escuela Nueva', { exact: true })).toBeVisible()
    expect(registrations).toEqual([firstEmail, secondEmail, secondEmail, firstEmail])
    expect(registrationKeys).toEqual([firstKey, secondKey, secondKey, firstKey])
  })

  test('tabs already open and opened during sign-up preserve the account until its organization is created', async ({
    context,
    page,
    baseURL
  }) => {
    const background = await openBackgroundTab(context)
    await background.goto('/admin')
    await expect(adminEntry(background)).toBeVisible()
    await openSignUp(page)
    await fillSignUp(page)
    const organizationRequested = Promise.withResolvers<void>()
    const saveOrganization = Promise.withResolvers<void>()
    await page.route(
      '**/api/organizations',
      async (route) => {
        organizationRequested.resolve()
        await saveOrganization.promise
        const response = api.handle('POST', '/organizations', route.request().postDataJSON())
        await route.fulfill(response)
      },
      { times: 1 }
    )
    const pendingIdentity = background.waitForResponse(
      (response) => new URL(response.url()).pathname === '/api/auth/me' && response.status() === 401
    )
    let refreshes = 0
    await context.route('**/api/auth/refresh', async (route) => {
      refreshes += 1
      await route.fulfill({
        status: 401,
        headers: { 'set-cookie': 'atempo_access=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax' },
        json: { code: 'INVALID_CREDENTIALS' }
      })
    })
    const openedDuringSignUp = await openBackgroundTab(context)
    try {
      await submit(page)
      await organizationRequested.promise
      expect(await (await pendingIdentity).json()).toEqual({ code: 'INVALID_CREDENTIALS' })
      await openedDuringSignUp.goto('/admin')
      await expect(adminEntry(openedDuringSignUp)).toBeVisible()
      expect(refreshes).toBe(0)
      expect(await context.cookies(baseURL!)).toContainEqual(
        expect.objectContaining({ name: 'atempo_access', value: 'test-access', httpOnly: true })
      )
    } finally {
      saveOrganization.resolve()
    }
    for (const tab of [background, openedDuringSignUp]) {
      await expect(tab.getByText('Escuela Nueva', { exact: true })).toBeVisible()
      await expect(adminNavigation(tab)).toBeVisible()
    }
  })

  const registrationWarnings = [
    {
      title: 'a generic registration rejection',
      response: { status: 400, json: { code: 'INVALID_SIGNUP', message: 'Provider detail' } },
      warning: 'rejected'
    },
    {
      title: 'an unreadable bad-request body',
      response: { status: 400, body: 'Invalid JSON' },
      warning: 'rejected'
    },
    {
      title: 'an unclassified bad request',
      response: { status: 400, json: { code: 'UNKNOWN_REGISTRATION_ERROR' } },
      warning: 'rejected'
    },
    {
      title: 'an unclassified conflict',
      response: { status: 409, json: { message: 'Conflict detail' } },
      warning: 'rejected'
    },
    {
      title: 'a confirmed password policy failure',
      response: { status: 400, json: { code: 'SIGNUP_WEAK_PASSWORD' } },
      warning: 'weakPassword'
    },
    {
      title: 'validation without recognized fields',
      response: {
        status: 400,
        json: { code: 'VALIDATION_FAILED', details: [{ field: 'firstName' }] }
      },
      warning: 'validation'
    },
    {
      title: 'request validation',
      response: { status: 400, json: { code: 'VALIDATION' } },
      warning: 'validation'
    },
    {
      title: 'an unresolved registration attempt',
      response: { status: 503, json: { code: 'SIGNUP_RETRY_UNRESOLVED' } },
      warning: 'registrationUnresolved'
    },
    {
      title: 'service unavailability',
      response: { status: 503, json: { code: 'AUTH_PROVIDER_UNAVAILABLE' } },
      warning: 'connection'
    },
    {
      title: 'a lost connection',
      response: 'network',
      warning: 'connection'
    }
  ] as const

  for (const { locale, catalog } of [
    { locale: 'es-ES', catalog: adminEs },
    { locale: 'en-US', catalog: adminEn }
  ]) {
    test.describe(locale, () => {
      test.use({ locale })
      const text = catalog.signUp

      for (const { title, response, warning } of registrationWarnings) {
        test(`shows the form warning for ${title}`, async ({ page }) => {
          registrationFailure = response
          await openSignUp(page, text)
          await fillSignUp(page, {}, text)
          await submit(page, text)

          await expect(page.getByRole('alert')).toHaveText(text.errors[warning])
          await expect(page.getByLabel(text.organizationName, { exact: true })).toHaveValue(
            'Escuela Nueva'
          )
          await expect(documentField(page, text)).toHaveValue('b-12.345.678')
          await expect(page.getByLabel(text.firstName, { exact: true })).toHaveValue('Nora')
          await expect(page.getByLabel(text.lastName, { exact: true })).toHaveValue('Vidal')
          await expect(page.getByLabel(text.email, { exact: true })).toHaveValue(
            'nora@escuela.example'
          )
          await expect(page.getByLabel(text.password, { exact: true })).toHaveValue('texto-visible')
          await expect(page.getByRole('button', { name: text.submit, exact: true })).toBeEnabled()
          expect(registrations).toEqual(['nora@escuela.example'])
          expect(api.requests).toEqual([])
        })
      }

      test('keeps the attempt and shows help after an ambiguous signup', async ({ page }) => {
        registrationFailure = { status: 400, json: { code: 'INVALID_SIGNUP' } }
        await openSignUp(page, text)
        await fillSignUp(page, {}, text)
        await submit(page, text)
        await expect(page.getByRole('alert')).toHaveText(text.errors.rejected)

        registrationFailure = { status: 503, json: { code: 'SIGNUP_RETRY_UNRESOLVED' } }
        await submit(page, text)
        await expect(page.getByRole('alert')).toHaveText(text.errors.registrationUnresolved)
        expect(registrationKeys).toHaveLength(2)
        expect(registrationKeys[0]).toBeTruthy()
        expect(registrationKeys[1]).toBe(registrationKeys[0])
        await expect(page.getByLabel(text.email, { exact: true })).toHaveValue(
          'nora@escuela.example'
        )
        await expect(page.getByLabel(text.password, { exact: true })).toHaveValue('texto-visible')
        expect(api.requests).toEqual([])
      })

      test('associates validation messages with the recognized fields', async ({ page }) => {
        registrationFailure = {
          status: 400,
          json: {
            code: 'VALIDATION_FAILED',
            details: [{ field: 'email' }, { field: 'password' }, { field: 'firstName' }]
          }
        }
        await openSignUp(page, text)
        await fillSignUp(page, {}, text)
        await submit(page, text)

        const email = page.getByLabel(text.email, { exact: true })
        const password = page.getByLabel(text.password, { exact: true })
        await expect(email).toHaveAccessibleDescription(text.errors.email)
        await expect(email).toHaveAttribute('aria-invalid', 'true')
        await expect(password).toHaveAccessibleDescription(text.errors.password)
        await expect(password).toHaveAttribute('aria-invalid', 'true')
        await expect(page.getByLabel(text.firstName, { exact: true })).toHaveAttribute(
          'aria-invalid',
          'false'
        )
        await expect(page.getByRole('alert')).toHaveCount(0)
        expect(registrations).toEqual(['nora@escuela.example'])
        expect(api.requests).toEqual([])
      })

      test('offers sign-in for an explicit existing-account conflict', async ({ page }) => {
        await page.route('**/api/auth/signup-recovery', (route) =>
          route.fulfill({ status: 409, json: { code: 'SIGNUP_ALREADY_LINKED' } })
        )
        await openSignUp(page, text)
        await fillSignUp(page, { email: 'profesor@atempo.test' }, text)
        await submit(page, text)

        await expect(page.getByLabel(text.email, { exact: true })).toHaveAccessibleDescription(
          text.errors.existingAccountSignIn
        )
        await expect(page.getByRole('alert')).toHaveCount(0)
        expect(registrations).toEqual(['profesor@atempo.test'])
        expect(api.requests).toEqual([])

        await page.getByRole('button', { name: text.signIn, exact: true }).click()
        await expect(
          page.getByRole('heading', { level: 1, name: catalog.entry.title })
        ).toBeVisible()
      })
    })
  }

  test('recovers the same signup after email verification', async ({ page }) => {
    let verified = false
    const keys: (string | null)[] = []
    let recoveries = 0
    await page.route('**/api/auth/signup-recovery', async (route) => {
      recoveries++
      expect(await route.request().headerValue('x-signup-recovery-proof')).toBe('valid-test-proof')
      expect(await route.request().headerValue('idempotency-key')).toBe(keys[0])
      await route.fulfill({
        status: 200,
        json: { email: 'nora@escuela.example', profile: 'admin', person: null }
      })
    })
    await page.route('**/api/organizations', async (route) => {
      keys.push(await route.request().headerValue('idempotency-key'))
      if (!verified) return route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } })
      return route.fulfill(api.handle('POST', '/organizations', route.request().postDataJSON()))
    })
    await openSignUp(page)
    await fillSignUp(page)
    await submit(page)
    await expect(page.getByText(/Verifica tu correo con el mensaje de Auth0/)).toBeVisible()
    verified = true
    await submit(page)
    await expect(adminNavigation(page)).toBeVisible()
    expect(recoveries).toBe(1)
    expect(registrations).toHaveLength(1)
    expect(new Set(keys).size).toBe(1)
  })

  test('recovers signup after reloading during email verification', async ({ page }) => {
    let verified = false
    let recoveries = 0
    await page.route('**/api/auth/signup-recovery', async (route) => {
      recoveries++
      expect(await route.request().headerValue('x-signup-recovery-proof')).toBeNull()
      await route.fulfill({
        status: 200,
        json: { email: 'nora@escuela.example', profile: 'admin', person: null }
      })
    })
    await page.route('**/api/organizations', async (route) => {
      if (!verified) return route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } })
      return route.fulfill(api.handle('POST', '/organizations', route.request().postDataJSON()))
    })
    await openSignUp(page)
    await fillSignUp(page)
    await submit(page)
    await expect(page.getByText(/Verifica tu correo con el mensaje de Auth0/)).toBeVisible()
    verified = true
    registrationFailure = { status: 409, json: { code: 'USER_EXISTS' } }
    await page.reload()
    await openSignUp(page)
    await fillSignUp(page)
    await submit(page)
    await expect(adminNavigation(page)).toBeVisible()
    expect(recoveries).toBe(1)
    expect(registrations).toHaveLength(2)
  })

  test('does not create an organization when the session changes during signup recovery', async ({
    context,
    page
  }) => {
    const recoveryStarted = Promise.withResolvers<void>()
    const finishRecovery = Promise.withResolvers<void>()
    let organizationAttempts = 0
    await page.route('**/api/organizations', async (route) => {
      organizationAttempts++
      await route.fulfill({ status: 401, json: { code: 'INVALID_TOKEN' } })
    })
    await page.route('**/api/auth/signup-recovery', async (route) => {
      recoveryStarted.resolve()
      await finishRecovery.promise
      await route.fulfill({
        status: 200,
        json: { email: 'nora@escuela.example', profile: 'admin', person: null }
      })
    })
    const other = await context.newPage()
    try {
      await other.goto('/admin')
      await openSignUp(page)
      await fillSignUp(page)
      await submit(page)
      await submit(page)
      await recoveryStarted.promise
      await other.evaluate(() => localStorage.setItem('atempo-web-session-change', 'other-session'))
      finishRecovery.resolve()
      await expect(page.getByRole('alert')).toBeVisible()
      expect(organizationAttempts).toBe(1)
      expect(api.requests).toEqual([])
    } finally {
      finishRecovery.resolve()
      await other.close()
    }
  })

  test('a document that already has an organization shows its own message', async ({ page }) => {
    await openSignUp(page)
    await fillSignUp(page, { document: 'B87654321' })
    await submit(page)
    await expect(
      page.getByText('Ya hay una cuenta con este documento.', { exact: true })
    ).toBeVisible()
    await expect(documentField(page)).toBeEnabled()
    await expect(page.getByRole('navigation', { name: 'Administración', exact: true })).toHaveCount(
      0
    )
  })

  for (const { locale, text } of [
    { locale: 'Español', text: adminEs.signUp },
    { locale: 'English', text: adminEn.signUp }
  ]) {
    test(`an uncertain retry conflict keeps the same attempt and offers help in ${locale}`, async ({
      page
    }) => {
      await openSignUp(page)
      if (locale === 'English') {
        await page
          .getByRole('group', { name: 'Idioma' })
          .getByRole('button', { name: 'English' })
          .click()
      }
      await fillSignUp(page, {}, text)
      const keys: (string | null)[] = []
      await page.route('**/api/organizations', async (route) => {
        keys.push(await route.request().headerValue('idempotency-key'))
        if (keys.length === 1) return route.abort()
        return route.fulfill({ status: 409, json: { message: 'El tax_id ya existe.' } })
      })
      await submit(page, text)
      await expect(page.getByRole('alert')).toHaveText(text.errors.connection)
      await expect(documentField(page, text)).toBeDisabled()
      await expect(page.getByLabel(text.email, { exact: true })).toBeDisabled()
      await submit(page, text)
      await expect(page.getByRole('alert')).toHaveText(text.errors.unresolved)
      await expect(documentField(page, text)).toBeDisabled()
      await expect(page.getByRole('button', { name: text.submit, exact: true })).toBeEnabled()
      await submit(page, text)
      await expect(page.getByRole('alert')).toHaveText(text.errors.unresolved)
      expect(keys).toHaveLength(3)
      expect(keys[0]).toBeTruthy()
      expect(new Set(keys).size).toBe(1)
    })
  }

  test('another tab cannot interrupt sign-up while the duplicate tax ID is corrected', async ({
    context,
    page
  }) => {
    let provisionalRefreshes = 0
    const duplicateShown = Promise.withResolvers<void>()
    const hasAccessCookie = /(?:^|;\s*)atempo_access=test-access(?:;|$)/
    await context.route(/\/api\/auth\/me$/, async (route) => {
      if (signedUp === null) return route.fallback()
      const cookie = (await route.request().headerValue('cookie')) ?? ''
      if (!hasAccessCookie.test(cookie)) return route.fulfill({ status: 401, json: {} })
      if (api.sessionPerson(signedUp) !== null) return route.fallback()
      return route.fulfill({ status: 401, json: { code: 'WEB_PROFILE_UNAVAILABLE' } })
    })
    await context.route(/\/api\/auth\/refresh$/, async (route) => {
      if (signedUp === null || api.sessionPerson(signedUp) !== null) return route.fallback()
      const cookie = (await route.request().headerValue('cookie')) ?? ''
      if (!hasAccessCookie.test(cookie)) return route.fallback()
      provisionalRefreshes++
      await duplicateShown.promise
      return route.fulfill({
        status: 401,
        json: {},
        headers: { 'set-cookie': 'atempo_access=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax' }
      })
    })
    await context.route(/\/api\/organizations$/, async (route) => {
      const cookie = (await route.request().headerValue('cookie')) ?? ''
      if (!hasAccessCookie.test(cookie)) return route.fulfill({ status: 401, json: {} })
      return route.fallback()
    })

    const anotherTab = await context.newPage()
    try {
      await anotherTab.goto('/admin')
      await expect(adminEntry(anotherTab)).toBeVisible()
      const provisionalIdentity = anotherTab.waitForResponse(
        (response) => response.url().endsWith('/api/auth/me') && response.status() === 401
      )
      await openSignUp(page)
      await fillSignUp(page, { document: 'B87654321' })
      await submit(page)
      await expect(page.getByText('Ya hay una cuenta con este documento.')).toBeVisible()
      duplicateShown.resolve()

      expect((await (await provisionalIdentity).json()).code).toBe('WEB_PROFILE_UNAVAILABLE')
      await expect(anotherTab.getByRole('navigation', { name: 'Administración' })).toHaveCount(0)
      await expect(adminEntry(anotherTab)).toBeVisible()

      await documentField(page).fill('B12345678')
      await submit(page)
      for (const tab of [page, anotherTab]) {
        await expect(tab.getByRole('navigation', { name: 'Administración' })).toBeVisible()
        await expect(tab.getByText('Escuela Nueva', { exact: true })).toBeVisible()
      }
      expect(registrations).toEqual(['nora@escuela.example'])
      expect(provisionalRefreshes).toBe(0)
    } finally {
      duplicateShown.resolve()
      await anotherTab.close()
    }
  })

  test('retries an organization after its successful response is lost with the same attempt', async ({
    page
  }) => {
    await openSignUp(page)
    await fillSignUp(page)
    const keys: (string | null)[] = []
    let saved: ReturnType<typeof api.handle> | undefined
    await page.route('**/api/organizations', async (route) => {
      keys.push(await route.request().headerValue('idempotency-key'))
      if (!saved) {
        saved = api.handle('POST', '/organizations', route.request().postDataJSON())
        await route.abort()
        return
      }
      await route.fulfill(saved)
    })
    await submit(page)
    await expect(page.getByRole('alert')).toHaveText(adminEs.signUp.errors.connection)
    await expect(page.getByLabel(adminEs.signUp.organizationName, { exact: true })).toBeDisabled()
    await submit(page)
    await expect(adminNavigation(page)).toBeVisible()
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
    expect(api.requests.filter((item) => item.path === '/organizations')).toHaveLength(1)
    expect(registrations).toEqual(['nora@escuela.example'])
  })

  test('keeps an uncertain attempt locked while an earlier server instance may still commit', async ({
    page
  }) => {
    await openSignUp(page)
    await fillSignUp(page)
    const keys: (string | null)[] = []
    let earlierPayload: unknown
    const saved: { response?: ReturnType<typeof api.handle> } = {}
    await page.route('**/api/organizations', async (route) => {
      keys.push(await route.request().headerValue('idempotency-key'))
      if (keys.length === 1) {
        earlierPayload = route.request().postDataJSON()
        return route.abort()
      }
      if (!saved.response)
        return route.fulfill({ status: 409, json: { message: 'El tax_id ya existe.' } })
      expect(route.request().postDataJSON()).toEqual(earlierPayload)
      return route.fulfill(saved.response)
    })
    await submit(page)
    await expect(page.getByRole('alert')).toHaveText(adminEs.signUp.errors.connection)
    await submit(page)
    await expect(page.getByRole('alert')).toHaveText(adminEs.signUp.errors.unresolved)
    await expect(documentField(page)).toBeDisabled()
    saved.response = api.handle('POST', '/organizations', earlierPayload)
    await submit(page)
    await expect(adminNavigation(page)).toBeVisible()
    expect(keys).toHaveLength(3)
    expect(keys[0]).toBeTruthy()
    expect(new Set(keys).size).toBe(1)
    expect(api.requests.filter((item) => item.path === '/organizations')).toHaveLength(1)
  })

  for (const cause of ['expired token', 'changed session'] as const) {
    for (const persisted of [false, true]) {
      test(`recovers an uncertain signup after ${cause}, persisted ${persisted}, without changing the request`, async ({
        page
      }) => {
        await openSignUp(page)
        await fillSignUp(page)
        const keys: (string | null)[] = []
        const payloads: unknown[] = []
        let recoveries = 0
        let saved: ReturnType<typeof api.handle> | undefined
        await page.route('**/api/auth/signup-recovery', async (route) => {
          recoveries += 1
          expect(await route.request().headerValue('x-signup-recovery-proof')).toBe(
            'valid-test-proof'
          )
          expect(await route.request().headerValue('idempotency-key')).toBe(keys[0])
          if (recoveries === 1)
            return route.fulfill({ status: 401, json: { code: 'INVALID_CREDENTIALS' } })
          return route.fulfill({
            status: 200,
            json: { email: 'nora@escuela.example', profile: 'admin', person: null }
          })
        })
        await page.route('**/api/organizations', async (route) => {
          keys.push(await route.request().headerValue('idempotency-key'))
          payloads.push(route.request().postDataJSON())
          if (keys.length === 1) {
            if (persisted)
              saved = api.handle('POST', '/organizations', route.request().postDataJSON())
            return route.abort()
          }
          if (cause === 'expired token' && keys.length === 2)
            return route.fulfill({ status: 401, json: { code: 'INVALID_TOKEN' } })
          return route.fulfill(
            saved ?? api.handle('POST', '/organizations', route.request().postDataJSON())
          )
        })
        await submit(page)
        await expect(page.getByRole('alert')).toHaveText(adminEs.signUp.errors.connection)
        if (cause === 'changed session') {
          await page.evaluate(() =>
            localStorage.setItem('atempo-web-session-change', 'other-session')
          )
        } else {
          await submit(page)
          await expect(page.getByRole('alert')).toHaveText(adminEs.signUp.errors.unresolved)
        }
        if (cause === 'changed session') await submit(page)
        await submit(page)
        await expect(page.getByRole('alert')).toHaveText(adminEs.signUp.errors.unresolved)
        await expect(documentField(page)).toBeDisabled()
        await submit(page)
        await expect(adminNavigation(page)).toBeVisible()
        expect(recoveries).toBe(2)
        expect(new Set(keys).size).toBe(1)
        expect(keys[0]).toBeTruthy()
        expect(
          payloads.every((payload) => JSON.stringify(payload) === JSON.stringify(payloads[0]))
        ).toBe(true)
        expect(api.requests.filter((item) => item.path === '/organizations')).toHaveLength(1)
      })
    }
  }

  for (const { locale, text } of [
    { locale: 'Español', text: adminEs.signUp },
    { locale: 'English', text: adminEn.signUp }
  ]) {
    test(`changing email after a document conflict requires new credentials in ${locale}`, async ({
      page
    }) => {
      const credentials: { email: string; password: string }[] = []
      let recoveryCalls = 0
      await page.route('**/api/auth/register', async (route) => {
        credentials.push(route.request().postDataJSON())
        await route.fallback()
      })
      await page.route('**/api/auth/signup-recovery', async (route) => {
        recoveryCalls++
        await route.abort()
      })
      let organizations = 0
      await page.route('**/api/organizations', async (route) => {
        organizations++
        if (organizations === 1)
          return route.fulfill({ status: 409, json: { message: 'El documento ya existe.' } })
        return route.fulfill(api.handle('POST', '/organizations', route.request().postDataJSON()))
      })
      await openSignUp(page)
      if (locale === 'English') {
        await page
          .getByRole('group', { name: 'Idioma' })
          .getByRole('button', { name: 'English' })
          .click()
      }
      await fillSignUp(page, {}, text)
      await submit(page, text)
      await expect(page.getByText(text.errors.existingDocument)).toBeVisible()
      const password = page.getByLabel(text.password, { exact: true })
      await expect(password).toBeDisabled()
      await page.getByLabel(text.email, { exact: true }).fill('new@escuela.example')
      await expect(password).toBeEnabled()
      await expect(password).toHaveValue('')
      await documentField(page, text).fill('B11223344')
      await submit(page, text)
      expect(credentials).toHaveLength(1)
      await password.fill('NewPassword123!')
      await submit(page, text)
      await expect(
        page.getByRole('navigation', {
          name: locale === 'English' ? 'Administration' : 'Administración',
          exact: true
        })
      ).toBeVisible()
      expect(credentials).toEqual([
        { email: 'nora@escuela.example', password: 'texto-visible' },
        { email: 'new@escuela.example', password: 'NewPassword123!' }
      ])
      expect(registrationKeys[0]).toBeTruthy()
      expect(registrationKeys[1]).toBeTruthy()
      expect(registrationKeys[1]).not.toBe(registrationKeys[0])
      expect(recoveryCalls).toBe(0)
    })
  }

  test('equivalent normalized email retains the original recovery proof and attempt', async ({
    page
  }) => {
    let recoveries = 0
    const keys: (string | null)[] = []
    await page.route('**/api/auth/signup-recovery', async (route) => {
      recoveries++
      expect(await route.request().headerValue('x-signup-recovery-proof')).toBe('valid-test-proof')
      expect(await route.request().headerValue('idempotency-key')).toBe(keys[0])
      await route.fulfill({
        status: 200,
        json: { email: 'nora@escuela.example', profile: 'admin', person: null }
      })
    })
    await page.route('**/api/organizations', async (route) => {
      keys.push(await route.request().headerValue('idempotency-key'))
      if (keys.length === 1)
        return route.fulfill({ status: 409, json: { message: 'El documento ya existe.' } })
      if (keys.length === 2) return route.fulfill({ status: 401, json: { code: 'INVALID_TOKEN' } })
      return route.fulfill(api.handle('POST', '/organizations', route.request().postDataJSON()))
    })
    await openSignUp(page)
    await fillSignUp(page)
    await submit(page)
    await expect(page.getByText('Ya hay una cuenta con este documento.')).toBeVisible()
    await page.getByLabel(adminEs.signUp.email, { exact: true }).fill('NORA@ESCUELA.EXAMPLE')
    await expect(page.getByLabel(adminEs.signUp.password, { exact: true })).toBeDisabled()
    await documentField(page).fill('B11223344')
    await submit(page)
    await submit(page)
    await expect(adminNavigation(page)).toBeVisible()
    expect(recoveries).toBe(1)
    expect(new Set(keys).size).toBe(1)
    expect(registrations).toHaveLength(1)
  })

  test('recovers after a corrected document encounters an expired session', async ({ page }) => {
    await openSignUp(page)
    await fillSignUp(page)
    const keys: (string | null)[] = []
    let recoveries = 0
    await page.route('**/api/auth/signup-recovery', async (route) => {
      recoveries++
      expect(await route.request().headerValue('x-signup-recovery-proof')).toBe('valid-test-proof')
      expect(await route.request().headerValue('idempotency-key')).toBe(keys[0])
      await route.fulfill({
        status: 200,
        json: { email: 'nora@escuela.example', profile: 'admin', person: null }
      })
    })
    await page.route('**/api/organizations', async (route) => {
      keys.push(await route.request().headerValue('idempotency-key'))
      if (keys.length === 1)
        return route.fulfill({ status: 409, json: { message: 'El documento ya existe.' } })
      if (keys.length === 2) return route.fulfill({ status: 401, json: { code: 'INVALID_TOKEN' } })
      expect(route.request().postDataJSON().tax_id).toBe('B11223344')
      return route.fulfill(api.handle('POST', '/organizations', route.request().postDataJSON()))
    })
    await submit(page)
    await expect(page.getByText('Ya hay una cuenta con este documento.')).toBeVisible()
    await documentField(page).fill('B11223344')
    await submit(page)
    await submit(page)
    await expect(adminNavigation(page)).toBeVisible()
    expect(recoveries).toBe(1)
    expect(new Set(keys).size).toBe(1)
    expect(registrations).toHaveLength(1)
  })

  test('uses the current password and original proof after a conflict and session change', async ({
    page
  }) => {
    await openSignUp(page)
    await fillSignUp(page)
    const keys: (string | null)[] = []
    let recoveries = 0
    await page.route('**/api/auth/signup-recovery', async (route) => {
      recoveries++
      expect(route.request().postDataJSON().password).toBe('NewPassword123!')
      expect(await route.request().headerValue('x-signup-recovery-proof')).toBe('valid-test-proof')
      expect(await route.request().headerValue('idempotency-key')).toBe(keys[0])
      await route.fulfill({
        status: 200,
        json: { email: 'nora@escuela.example', profile: 'admin', person: null }
      })
    })
    await page.route('**/api/organizations', async (route) => {
      keys.push(await route.request().headerValue('idempotency-key'))
      if (keys.length === 1)
        return route.fulfill({ status: 409, json: { message: 'El documento ya existe.' } })
      expect(route.request().postDataJSON().tax_id).toBe('B11223344')
      await route.fulfill(api.handle('POST', '/organizations', route.request().postDataJSON()))
    })
    await submit(page)
    await expect(page.getByText(adminEs.signUp.passwordSetHint)).toBeVisible()
    await expect(page.locator('#sign-up-password')).toBeDisabled()
    await documentField(page).fill('B11223344')
    await page.evaluate(() => localStorage.setItem('atempo-web-session-change', 'other-session'))
    await submit(page)
    await expect(page.getByText(adminEs.signUp.currentPasswordHint)).toBeVisible()
    await page.locator('#sign-up-password').fill('NewPassword123!')
    await submit(page)
    await expect(adminNavigation(page)).toBeVisible()
    expect(recoveries).toBe(1)
    expect(new Set(keys).size).toBe(1)
    expect(registrations).toHaveLength(1)
  })

  test('does not create an account when the router lacks signup recovery support', async ({
    page
  }) => {
    await page.route('**/api/auth/signup-capabilities', (route) =>
      route.fulfill({ status: 404, json: {} })
    )
    await openSignUp(page)
    await fillSignUp(page)
    await submit(page)
    await expect(page.getByRole('alert')).toHaveText(adminEs.signUp.errors.connection)
    expect(registrations).toEqual([])
    expect(api.requests.filter((item) => item.path === '/organizations')).toHaveLength(0)
  })

  test('does not send an organization request until registration provides recovery proof', async ({
    page
  }) => {
    await openSignUp(page)
    await fillSignUp(page)
    await page.route(
      '**/api/auth/register',
      async (route) => {
        await route.fulfill({
          status: 201,
          json: { email: 'nora@escuela.example', profile: 'admin', person: null }
        })
      },
      { times: 1 }
    )
    await submit(page)
    await expect(page.getByRole('alert')).toHaveText(adminEs.signUp.errors.connection)
    expect(api.requests.filter((item) => item.path === '/organizations')).toHaveLength(0)
    await submit(page)
    await expect(adminNavigation(page)).toBeVisible()
    expect(api.requests.filter((item) => item.path === '/organizations')).toHaveLength(1)
  })

  test('if saving the organization fails, the retry does not register the email again', async ({
    page
  }) => {
    await openSignUp(page)
    await fillSignUp(page)
    api.nextFailure = { status: 503, message: 'API no disponible' }
    await submit(page)
    await expect(page.getByRole('alert')).toHaveText(adminEs.signUp.errors.connection)
    await submit(page)
    await expect(
      page.getByRole('navigation', { name: 'Administración', exact: true })
    ).toBeVisible()
    expect(registrations).toEqual(['nora@escuela.example'])
  })

  for (const failure of ['network', 'service'] as const) {
    test(`organization ${failure} failure shows English guidance and retains the form`, async ({
      page
    }) => {
      await openSignUp(page)
      await page
        .getByRole('group', { name: 'Idioma' })
        .getByRole('button', { name: 'English' })
        .click()
      await fillSignUp(page, {}, adminEn.signUp)
      if (failure === 'network') {
        await page.route('**/api/organizations', (route) => route.abort(), { times: 1 })
      } else {
        api.nextFailure = { status: 503, message: 'Unavailable' }
      }
      await submit(page, adminEn.signUp)
      await expect(page.getByRole('alert')).toHaveText(adminEn.signUp.errors.connection)
      await expect(page.getByLabel(adminEn.signUp.email, { exact: true })).toHaveValue(
        'nora@escuela.example'
      )
    })
  }

  test('a different session arriving during organization creation cannot complete the first form', async ({
    context,
    page
  }) => {
    const anotherTab = await context.newPage()
    await openSignUp(page)
    await fillSignUp(page, { email: 'first@escuela.example' })
    await openSignUp(anotherTab)
    await fillSignUp(anotherTab, {
      email: 'other@escuela.example',
      organization: 'Otra Escuela',
      document: 'X1234567L'
    })
    const pending = await holdResponse(page, '/api/organizations', {
      status: 201,
      json: { organization: {}, person: {} }
    })
    try {
      await submit(page)
      await pending.requested
      const verified = page.waitForEvent('requestfinished', async (request) => {
        if (new URL(request.url()).pathname !== '/api/auth/me') return false
        return (await request.response())?.status() === 200
      })
      await submit(anotherTab)
      await verified
      pending.release()
      await pending.sent
      await expect(page.getByLabel(adminEs.signUp.email, { exact: true })).toHaveValue(
        'first@escuela.example'
      )
      await expect(adminNavigation(page)).toHaveCount(0)
    } finally {
      pending.release()
      await page.unrouteAll({ behavior: 'wait' })
      await context.unrouteAll({ behavior: 'wait' })
      await anotherTab.close()
    }
  })

  for (const status of [201, 401, 409, 503]) {
    test(`discards an old session organization response ${status} and releases submission`, async ({
      context,
      page
    }) => {
      const anotherTab = await context.newPage()
      await openSignUp(page)
      await fillSignUp(page, { email: 'first@escuela.example' })
      await openSignUp(anotherTab)
      await fillSignUp(anotherTab, {
        email: 'other@escuela.example',
        organization: 'Otra Escuela',
        document: 'X1234567L'
      })
      const pending = await holdResponse(page, '/api/organizations', {
        status,
        json:
          status === 201 ? { organization: {}, person: {} } : { message: 'El tax_id ya existe.' }
      })
      try {
        await submit(page)
        await pending.requested
        const verified = page.waitForEvent('requestfinished', async (request) => {
          if (new URL(request.url()).pathname !== '/api/auth/me') return false
          return (await request.response())?.status() === 200
        })
        await submit(anotherTab)
        await verified
        await expect(
          page.getByRole('button', { name: adminEs.signUp.submit, exact: true })
        ).toBeEnabled()
        await expect(documentField(page)).toBeDisabled()
        pending.release()
        await pending.sent
        await expect(page.getByRole('alert')).toHaveCount(0)
        await expect(documentField(page)).toBeDisabled()
        await expect(page.getByLabel(adminEs.signUp.email, { exact: true })).toHaveValue(
          'first@escuela.example'
        )
        await expect(adminNavigation(page)).toHaveCount(0)
      } finally {
        pending.release()
        await page.unrouteAll({ behavior: 'wait' })
        await context.unrouteAll({ behavior: 'wait' })
        await anotherTab.close()
      }
    })
  }

  test('Entrar goes back to the login', async ({ page }) => {
    await openSignUp(page)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await expect(adminEntry(page)).toBeVisible()
  })
})

test.describe('with an English browser', () => {
  test.use({ locale: 'en-US' })

  async function signIn(page: Page, password = 'auth0-password'): Promise<void> {
    await page.getByLabel('Email', { exact: true }).fill('profesor@atempo.test')
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  }

  test('opens the entry in the browser language', async ({ page }) => {
    await page.goto('/admin')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByRole('heading', { level: 1, name: 'Administration' })).toBeVisible()
    await expect(page.getByRole('switch', { name: 'Dark theme', exact: true })).toBeVisible()
    await signIn(page, 'otra-clave')
    await expect(page.getByRole('alert')).toHaveText(
      "The email or password isn't right. Check them and try again."
    )
    await page
      .getByRole('group', { name: 'Language' })
      .getByRole('button', { name: 'Español' })
      .click()
    await expect(page.getByRole('heading', { level: 1, name: 'Administración' })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  })

  test('shows the organization sign-up in English', async ({ page }) => {
    await page.goto('/admin')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Create account' })).toBeVisible()
    await expect(page.getByLabel('Organization name', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await expect(page.getByText('Enter the organization name.', { exact: true })).toBeVisible()
    await expect(
      page.getByText('The password needs at least 8 characters.', { exact: true })
    ).toBeVisible()
  })

  test('switches the header, dates and errors to English and back', async ({ page }) => {
    await page.goto('/admin')
    await signIn(page)
    const nav = page.getByRole('navigation', { name: 'Administration', exact: true })
    await expect(nav.getByRole('link')).toHaveText(['Home', 'People', 'Courses', 'My classes'])
    await nav.getByRole('link', { name: 'Courses', exact: true }).click()
    await page.getByRole('link', { name: 'AI Engineering', exact: true }).click()
    await expect(page.getByRole('link', { name: 'November 19, 2026', exact: true })).toBeVisible()

    await nav.getByRole('link', { name: 'People', exact: true }).click()
    await page.getByRole('button', { name: 'Invite person', exact: true }).click()
    await page.getByRole('button', { name: 'Prepare invitation', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText("Enter the person's first name.")
    await page.getByLabel('First name', { exact: true }).fill('Carla')
    await page.getByLabel('Last name', { exact: true }).fill('Pérez')
    await page.getByLabel('ID document', { exact: true }).fill('Y0000001')
    await page.getByLabel('Email', { exact: true }).fill('carla@clase.test')
    await page.getByRole('button', { name: 'Prepare invitation', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText(
      "Invitation ready for Carla Pérez. It's waiting to be activated."
    )

    await page
      .getByRole('group', { name: 'Language' })
      .getByRole('button', { name: 'Español' })
      .click()
    await expect(page.getByRole('status')).toHaveText(
      'Invitación preparada para Carla Pérez. Queda pendiente de activación.'
    )
    await page.getByRole('button', { name: 'Invitar persona', exact: true }).click()
    await page.getByRole('button', { name: 'Preparar invitación', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText('Escribe el nombre de la persona.')
    await expect(
      page.getByRole('navigation', { name: 'Administración', exact: true }).getByRole('link')
    ).toHaveText(['Inicio', 'Personas', 'Cursos', 'Mis clases'])
    await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  })
})

// Las capturas se hacen en macOS, como las de Electron: en Linux cambian las fuentes.
test('matches the admin entry and the sign-up screens at 1280 px', async ({ page }) => {
  test.skip(process.platform !== 'darwin', 'Las capturas de referencia son de macOS.')
  await page.clock.setFixedTime(new Date('2026-11-11T10:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  const screen = async (name: string): Promise<void> => {
    await page.evaluate(() => document.fonts.ready)
    await expect(page).toHaveScreenshot(name, { animations: 'disabled', fullPage: true })
  }
  await page.goto('/admin')
  await expect(adminEntry(page)).toBeVisible()
  await screen('admin-login-1280.png')

  await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Crear cuenta' })).toBeVisible()
  await screen('admin-sign-up-1280.png')

  await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click()
  await expect(page.getByText('Escribe un correo válido.', { exact: true })).toBeVisible()
  await screen('admin-sign-up-errors-1280.png')
})

test('matches the people table, the invitation form and the admin account form at 1280 px', async ({
  page
}) => {
  test.skip(process.platform !== 'darwin', 'Las capturas de referencia son de macOS.')
  await page.clock.setFixedTime(new Date('2026-11-11T10:00:00'))
  await page.setViewportSize({ width: 1280, height: 900 })
  const screen = async (name: string): Promise<void> => {
    await page.evaluate(() => document.fonts.ready)
    await expect(page).toHaveScreenshot(name, { animations: 'disabled', fullPage: true })
  }
  await enterAdmin(page)
  await adminNav(page, 'Personas')
  await expect(page.getByRole('row')).toHaveCount(5)
  await screen('admin-people-1280.png')
  await page.getByLabel('Curso', { exact: true }).selectOption({ label: 'Diseño UX/UI' })
  await expectPeople(page, ['Lucía García', 'Ana López'])
  await screen('admin-people-filters-1280.png')
  await page.getByLabel('Curso', { exact: true }).selectOption({ label: 'Todos' })

  await page.getByRole('button', { name: 'Invitar persona', exact: true }).click()
  await expect(page.getByRole('table')).toHaveCount(0)
  await screen('admin-person-invite-1280.png')

  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await page.getByRole('button', { name: 'Editar Ventura Rodríguez', exact: true }).click()
  await expect(page.getByRole('switch', { name: 'También soy profesor' })).toBeChecked()
  await screen('admin-person-own-account-1280.png')

  await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
  await inviteStudents(page, 2)
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(6)
  await screen('admin-people-invited-1280.png')
})

test.describe('people through api-router', () => {
  test('loads the organization and people from the API', async ({ page }) => {
    api.organization.name = 'Academia de la API'
    api.people = api.people.filter((person) => person.id !== 'person-student-luis')
    await enterAdmin(page)
    await expect(page.getByText('Academia de la API', { exact: true })).toBeVisible()
    await adminNav(page, 'Personas')
    await expect(page.getByRole('row')).toHaveCount(4)
    await expect(page.getByText('luis@neoland.example', { exact: true })).toHaveCount(0)
  })

  test('admin without organization sees the notice', async ({ page }) => {
    api.people = []
    await page.goto('/admin')
    await logInAdmin(page)
    await expect(
      page.getByText('Tu cuenta todavía no tiene una organización en aTempo.', { exact: true })
    ).toBeVisible()
    expect(api.requests).toEqual([])
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
    await expect(adminEntry(page)).toBeVisible()
  })

  test('invitation is saved through the API', async ({ page }) => {
    await enterAdmin(page)
    await invite(page, 'Nora Nueva', 'nora@clase.test', 'teacher')
    expect(api.requests.at(-1)).toMatchObject({
      method: 'POST',
      path: '/organizations/org-neoland/people',
      body: { first_name: 'Nora', last_name: 'Nueva', email: 'nora@clase.test', role: 'teacher' }
    })
    expect(api.people.find((person) => person.email === 'nora@clase.test')?.invitation_status).toBe(
      'pending'
    )
  })

  test('shows the API message when the invitation fails', async ({ page }) => {
    await enterAdmin(page)
    await adminNav(page, 'Personas')
    await page.getByRole('button', { name: 'Invitar persona', exact: true }).click()
    await page.getByLabel('Nombre', { exact: true }).fill('Otra')
    await page.getByLabel('Apellidos', { exact: true }).fill('Persona')
    await page.getByLabel('Documento de identidad', { exact: true }).fill('Z1234567')
    await page.getByLabel('Correo', { exact: true }).fill('otra@clase.test')
    api.nextFailure = { status: 409, message: 'Ya existe una persona con ese documento.' }
    await page.getByRole('button', { name: 'Preparar invitación', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Ya existe una persona con ese documento.')
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click()
    await expect(page.getByRole('row')).toHaveCount(5)
  })

  test('edits and deletes a person through the API', async ({ page }) => {
    await enterAdmin(page)
    await adminNav(page, 'Personas')
    await page.getByRole('button', { name: 'Editar Luis Martín', exact: true }).click()
    await page.getByLabel('Teléfono (opcional)', { exact: true }).fill('+34 600 999 000')
    await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Datos de Luis Martín actualizados.')
    expect(api.requests.at(-1)).toMatchObject({
      method: 'PATCH',
      path: '/people/person-student-luis',
      body: { phone: '+34 600 999 000', roles: ['student'] }
    })
    await page.getByRole('button', { name: 'Eliminar Luis Martín', exact: true }).click()
    await page
      .getByRole('dialog', { name: 'Eliminar persona', exact: true })
      .getByRole('button', { name: 'Eliminar', exact: true })
      .click()
    await expect(page.getByText('luis@neoland.example', { exact: true })).toHaveCount(0)
    expect(api.requests.slice(-2)).toMatchObject([
      { method: 'DELETE', path: '/people/person-student-luis' },
      { method: 'GET', path: planningCoursesPath }
    ])
  })

  test('expired session returns to the admin login', async ({ page }) => {
    await enterAdmin(page)
    await adminNav(page, 'Personas')
    await page.getByRole('button', { name: 'Editar Luis Martín', exact: true }).click()
    let attempts = 0
    await page.route('**/api/people/person-student-luis', (route) => {
      attempts += 1
      return route.fulfill({ status: 401, json: { code: 'INVALID_TOKEN' } })
    })
    await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
    await expect(adminEntry(page)).toBeVisible()
    expect(attempts).toBe(2)
  })

  test('pages through people and keeps the page after editing someone', async ({ page }) => {
    for (let index = 1; index <= 21; index++) {
      const dni = 10000000 + index
      api.people.push({
        ...api.people[2],
        id: `person-extra-${index}`,
        first_name: 'Extra',
        last_name: `${index}`,
        identification_document: `${dni}${'TRWAGMYFPDXBNJZSQVHLCKE'[dni % 23]}`,
        email: `extra${index}@neoland.example`
      })
    }
    await enterAdmin(page)
    await adminNav(page, 'Personas')
    await expect(page.getByText('1–10 de 25 personas', { exact: true })).toBeVisible()
    await page
      .getByRole('navigation', { name: 'Páginas de personas', exact: true })
      .getByRole('button', { name: 'Página 2', exact: true })
      .click()
    await expect(page.getByText('11–20 de 25 personas', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Editar Extra 10', exact: true }).click()
    await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Datos de Extra 10 actualizados.')
    await expect(page.getByText('11–20 de 25 personas', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Editar Extra 10', exact: true })).toBeVisible()
  })

  test('goes back to the first page of people when a filter changes', async ({ page }) => {
    for (let index = 1; index <= 41; index++) {
      const dni = 10000000 + index
      api.people.push({
        ...api.people[2],
        id: `person-extra-${index}`,
        first_name: 'Extra',
        last_name: `${index}`,
        identification_document: `${dni}${'TRWAGMYFPDXBNJZSQVHLCKE'[dni % 23]}`,
        email: `extra${index}@neoland.example`
      })
    }
    await enterAdmin(page)
    await adminNav(page, 'Personas')
    await page
      .getByRole('navigation', { name: 'Páginas de personas', exact: true })
      .getByRole('button', { name: 'Página 2', exact: true })
      .click()
    await expect(
      page.getByText(`${pageSize + 1}–${pageSize * 2} de 45 personas`, { exact: true })
    ).toBeVisible()
    await page.getByLabel('Nombre', { exact: true }).fill('extra')
    await expect(page.getByText(`1–${pageSize} de 41 personas`, { exact: true })).toBeVisible()
  })

  test('an unavailable API shows the notice and retries', async ({ page }) => {
    api.nextFailure = { status: 503, message: 'POSTGRES_API_UNAVAILABLE' }
    await page.goto('/admin')
    await logInAdmin(page)
    await expect(
      page.getByText('No se ha podido conectar con aTempo. Prueba otra vez.', { exact: true })
    ).toBeVisible()
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
    await expect(
      page.getByRole('navigation', { name: 'Administración', exact: true })
    ).toBeVisible()
  })
})

for (const secondDeletion of [false, true]) {
  test(`refreshes planning once when ${secondDeletion ? 'two courses disappear in succession' : 'a course disappears'} during session loading`, async ({
    page
  }) => {
    const seed = api.courses.find(({ id }) => id === 'course-design')!
    if (secondDeletion) api.courses.push({ ...seed, id: 'course-third', name: 'Otro curso' })
    const deleteDuringList = async (id: string): Promise<void> => {
      const path = courseSessionsPath(id)
      await page.route(
        `**/api${path}`,
        async (route) => {
          expect(api.handle('DELETE', planningCoursePath(id)).status).toBe(204)
          await route.fulfill(api.handle('GET', path))
        },
        { times: 1 }
      )
    }
    await deleteDuringList('course-design')
    if (secondDeletion) {
      const path = courseSessionsPath('course-third')
      await page.route(`**/api${path}`, async (route) => {
        const reads = api.requests.filter(
          ({ method, path }) => method === 'GET' && path === planningCoursesPath
        )
        if (reads.length === 2) {
          expect(api.handle('DELETE', planningCoursePath('course-third')).status).toBe(204)
        }
        await route.fulfill(api.handle('GET', path))
      })
    }
    await openSeedCourse(page)
    const sessions = page.getByRole('table', { name: 'Sesiones del curso' })
    await expect(sessions.getByRole('row').filter({ hasText: 'Aula 1' })).toBeVisible()
    await sessions.getByRole('link').click()
    await expect(page).toHaveURL(/\/admin\/sessions\/session-web$/)
    await adminNav(page, 'Cursos')
    await expect(page.getByRole('link', { name: 'AI Engineering', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Diseño UX/UI', exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Otro curso', exact: true })).toHaveCount(0)
    expect(
      api.requests.filter(({ method, path }) => method === 'GET' && path === planningCoursesPath)
    ).toHaveLength(2)
  })
}

for (const status of [401, 503]) {
  test(`keeps the existing ${status} treatment when loading course sessions`, async ({ page }) => {
    await page.route(`**/api${courseSessionsPath('course-design')}`, (route) =>
      route.fulfill({ status, json: { statusCode: status, message: 'Servicio no disponible' } })
    )
    await page.goto('/admin/courses')
    await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === `/api${courseSessionsPath('course-design')}` &&
          response.status() === status
      ),
      logInAdmin(page)
    ])
    if (status === 401) {
      await expect(adminEntry(page)).toBeVisible()
    } else {
      await expect(page.getByRole('status')).toHaveText(
        'No se ha podido conectar con aTempo. Prueba otra vez.'
      )
    }
    await expect(adminNavigation(page)).toHaveCount(0)
    expect(
      api.requests.filter(({ method, path }) => method === 'GET' && path === planningCoursesPath)
    ).toHaveLength(1)
  })
}
