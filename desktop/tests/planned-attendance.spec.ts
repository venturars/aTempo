import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { launchHiddenElectron } from './helpers/electron'

const router = process.env.ATEMPO_QA_FIXTURE_ROUTER
const directory = process.env.ATEMPO_QA_FIXTURE_DIRECTORY
const directoryToken = process.env.ATEMPO_QA_FIXTURE_DIRECTORY_TOKEN
const password = process.env.ATEMPO_QA_FIXTURE_PASSWORD
const web = process.env.ATEMPO_QA_FIXTURE_WEB

function civilTime(instant: number): { date: string; time: string } {
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Madrid',
    dateStyle: 'short',
    timeStyle: 'short'
  })
  const [date, time] = format.format(instant).split(' ')
  return { date, time }
}

type FixturePerson = {
  id: string
  organizationId: string
  identificationDocument: string
  email: string
  firstName: string
  lastName: string
  roles: ['teacher' | 'student']
  birthDate: null
  phone: null
  invitationStatus: 'active'
}

async function signIn(page: Page, email: string, fixturePassword: string): Promise<void> {
  await page.getByLabel('Correo', { exact: true }).fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill(fixturePassword)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
}

async function bearer(
  request: APIRequestContext,
  url: string,
  email: string,
  fixturePassword: string
): Promise<{ Authorization: string }> {
  const login = await request.post(url + '/auth/login', {
    data: { email, password: fixturePassword }
  })
  expect(login.status()).toBe(200)
  return { Authorization: 'Bearer ' + (await login.json()).accessToken }
}

test('opens the assigned lists and reloads a single persisted receipt across clients', async ({
  browser,
  request
}) => {
  test.skip(
    !router || !directory || !directoryToken || !web || !password,
    'Requires the isolated attendance deployment'
  )
  test.setTimeout(60_000)
  const routerUrl = router!
  const webUrl = web!
  const fixturePassword = password!
  const id = randomUUID()
  const organization = {
    id,
    name: 'Academia de pruebas',
    taxId: 'B' + id.slice(0, 8).toUpperCase()
  }
  const foreignId = randomUUID()
  const foreignOrganization = {
    id: foreignId,
    name: 'Academia de control',
    taxId: 'B' + foreignId.slice(0, 8).toUpperCase()
  }

  function person(
    firstName: string,
    role: 'teacher' | 'student',
    organizationId = id
  ): FixturePerson {
    return {
      id: randomUUID(),
      organizationId,
      identificationDocument: randomUUID().slice(0, 8),
      email: firstName.toLowerCase() + '-' + id.slice(0, 8) + '@attendance-fixture.test',
      firstName,
      lastName: 'Prueba',
      roles: [role],
      birthDate: null,
      phone: null,
      invitationStatus: 'active'
    }
  }

  const teacher = person('Docente', 'teacher')
  const otherTeacher = person('DocenteControl', 'teacher')
  const student = person('Alumna', 'student')
  const otherStudent = person('Control', 'student')
  const foreignStudent = person('Externa', 'student', foreignId)
  const course = {
    id: randomUUID(),
    organizationId: id,
    name: 'Álgebra de pruebas',
    teacherId: teacher.id,
    studentIds: [student.id],
    version: 1
  }
  const otherCourse = {
    ...course,
    id: randomUUID(),
    name: 'Historia de pruebas',
    teacherId: otherTeacher.id,
    studentIds: [otherStudent.id]
  }
  const now = Date.now()
  const today = civilTime(now)
  const startsAt = civilTime(now - 60_000)
  const session = {
    id: randomUUID(),
    organizationId: id,
    courseId: course.id,
    date: today.date,
    startsAt: startsAt.date === today.date ? startsAt.time : '00:00',
    endsAt: '23:59',
    room: 'Aula 1',
    version: 1
  }
  const concurrent = { ...session, id: randomUUID(), courseId: otherCourse.id }
  const future = {
    ...session,
    id: randomUUID(),
    date: civilTime(now + 86_400_000).date,
    startsAt: '08:00',
    endsAt: '09:00'
  }
  const directoryPath = directory + '/internal/admin-directory-state'
  const headers = { Authorization: 'Bearer ' + directoryToken }
  const snapshot = await request.get(directoryPath + '?format=2', { headers })
  expect(snapshot.status()).toBe(200)
  const { revision } = await snapshot.json()
  const seed = await request.patch(directoryPath, {
    headers,
    data: {
      revision,
      changes: {
        upserts: {
          organizations: [organization, foreignOrganization],
          people: [teacher, otherTeacher, student, otherStudent, foreignStudent],
          planningCourses: [course, otherCourse],
          sessions: [session, concurrent, future]
        }
      }
    }
  })
  expect(seed.status()).toBe(204)

  const assigned = await bearer(request, routerUrl, teacher.email, fixturePassword)
  const other = await bearer(request, routerUrl, otherTeacher.email, fixturePassword)
  const ownSession = routerUrl + '/sessions/' + session.id
  const otherSession = routerUrl + '/sessions/' + concurrent.id
  expect((await request.post(otherSession + '/open', { headers: other })).status()).toBe(200)
  expect((await request.get(otherSession + '/check-in-code', { headers: assigned })).status()).toBe(
    404
  )

  const firstBrowser = await browser.newContext({ locale: 'es-ES', timezoneId: 'America/New_York' })
  const cleanBrowser = await browser.newContext({ locale: 'es-ES', timezoneId: 'America/New_York' })
  const previousRouter = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = routerUrl
  try {
    const app = await launchHiddenElectron(['--api-transport=http'])
    try {
      const teacherPage = await app.firstWindow()
      await signIn(teacherPage, teacher.email, fixturePassword)
      await expect(teacherPage.getByRole('heading', { name: 'Hoy', exact: true })).toBeVisible()
      await expect(teacherPage.getByText('Alumna Prueba', { exact: true })).toBeVisible()
      await expect(teacherPage.getByText('Control Prueba', { exact: true })).toHaveCount(0)
      await teacherPage.getByRole('button', { name: 'Abrir lista', exact: true }).click()
      await expect(teacherPage.getByRole('img', { name: /QR/ })).toBeVisible()

      const studentPage = await firstBrowser.newPage()
      await studentPage.goto(webUrl)
      await signIn(studentPage, student.email, fixturePassword)
      await expect(studentPage.getByRole('heading', { name: /Alumna/ })).toBeVisible()
      await expect(studentPage.getByText('Próxima clase', { exact: true })).toBeVisible()
      await expect(studentPage.getByText('Historia de pruebas', { exact: true })).toHaveCount(0)

      const projected = await firstBrowser.request.get(
        webUrl + '/api/students/me/next-scheduled-session?time_zone=America%2FNew_York'
      )
      expect(await projected.json()).toMatchObject({
        session: { session_id: future.id, date: future.date },
        open_sessions: [{ session_id: session.id, date: session.date }]
      })
      let code = ''
      await expect
        .poll(
          async () => {
            const issued = await request.get(ownSession + '/check-in-code', { headers: assigned })
            expect(issued.status()).toBe(200)
            const payload = await issued.json()
            code = payload.code
            return Date.parse(payload.expiresAt) - Date.now()
          },
          { timeout: 15_000 }
        )
        .toBeGreaterThan(10_000)
      await expect(teacherPage.getByText(code, { exact: true })).toBeVisible()
      const scan =
        webUrl + '/student/check-in?' + new URLSearchParams({ code, session_id: session.id })
      const submitted = studentPage.waitForResponse(
        (response) =>
          response.url().endsWith('/api/check-ins') && response.request().method() === 'POST'
      )
      await studentPage.goto(scan)
      const arrival = await submitted
      expect(arrival.status()).toBe(201)
      expect(arrival.headers()['x-atempo-checkin-session']).toBe(session.id)
      expect(arrival.headers()['x-atempo-checkin-date']).toBe(session.date)
      await expect(studentPage.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
      const receiptUrl = studentPage.url()
      const mark = await arrival.json()
      const attempt = arrival.request().postDataJSON().attempt_id
      for (const control of [otherStudent, foreignStudent]) {
        const controlHeaders = await bearer(request, routerUrl, control.email, fixturePassword)
        const denied = await request.post(routerUrl + '/check-ins', {
          headers: controlHeaders,
          data: { code, session_id: session.id }
        })
        expect(denied.status()).toBe(400)
      }
      const originHeaders = { Origin: webUrl }
      const repeat = await firstBrowser.request.post(webUrl + '/api/check-ins', {
        headers: originHeaders,
        data: { code, expected_email: student.email, session_id: session.id, attempt_id: attempt }
      })
      expect(repeat.status()).toBe(200)
      expect((await repeat.json()).checkedInAt).toBe(mark.checkedInAt)
      await expect(teacherPage.getByText('Presente', { exact: true })).toBeVisible()
      expect((await request.post(ownSession + '/close', { headers: assigned })).status()).toBe(200)
      const recovered = await firstBrowser.request.post(webUrl + '/api/check-ins/receipt', {
        headers: originHeaders,
        data: { expected_email: student.email, session_id: session.id, attempt_id: attempt }
      })
      expect(recovered.status()).toBe(200)
      expect((await recovered.json()).checkedInAt).toBe(mark.checkedInAt)
      await teacherPage.reload()
      await expect(teacherPage.getByText('Presente', { exact: true })).toBeVisible()
      const ownMarks = await request.get(ownSession + '/attendances', { headers: assigned })
      expect(await ownMarks.json()).toEqual([
        expect.objectContaining({
          studentId: student.id,
          checkedInAt: mark.checkedInAt,
          status: 'present'
        })
      ])
      const untouched = await request.get(otherSession + '/attendances', { headers: other })
      expect(await untouched.json()).toEqual([
        expect.objectContaining({
          studentId: otherStudent.id,
          checkedInAt: null,
          status: 'pending'
        })
      ])

      const cleanPage = await cleanBrowser.newPage()
      await cleanPage.goto(webUrl)
      await signIn(cleanPage, student.email, fixturePassword)
      await expect(cleanPage.getByRole('heading', { name: /Alumna/ })).toBeVisible()
      await cleanPage.goto(receiptUrl)
      await expect(cleanPage.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
      await cleanPage.reload()
      await expect(cleanPage.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
      const history = await cleanBrowser.request.get(webUrl + '/api/students/me/attendances')
      expect(await history.json()).toEqual([
        {
          sessionId: session.id,
          date: session.date,
          checkedInAt: mark.checkedInAt,
          status: 'present'
        }
      ])
    } finally {
      await app.close()
    }
  } finally {
    await firstBrowser.close()
    await cleanBrowser.close()
    if (previousRouter === undefined) delete process.env.ATEMPO_API_ROUTER_URL
    else process.env.ATEMPO_API_ROUTER_URL = previousRouter
  }
})
