import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
  type Request
} from '@playwright/test'
import { storageKeys } from '../../web/src/storageKeys'
import type { StudentAttendance } from '../../web/src/student/history/studentAttendancesApi'
import type { NoticeKind } from '../../web/src/student/notice/studentNotices'
import {
  activeStudentPerson,
  invalidAttendanceTimestamps,
  mixedTimestampHistory,
  mockStudentAttendances,
  studentHistoryHeaders
} from './studentHistoryTestData'
import { classMorning, mockStudentSession, openStudentClass, signIn } from './studentSession'
import type { NoticeServer } from './studentNoticeTestData'

// Las pantallas del alumno en el móvil, en los dos temas.
// Son la referencia: un cambio de estilos o de componentes no puede mover ninguna.
const themes = ['atempo-oscuro', 'atempo-claro'] as const

async function pauseClassMorning(page: Page): Promise<void> {
  await page.clock.install({ time: new Date(classMorning.getTime() - 60_000) })
  await page.clock.pauseAt(classMorning)
}

// POST /check-ins del router responde que Ada ha llegado a su hora.
async function mockArrival(page: Page): Promise<string[]> {
  const received: string[] = []
  const saved: StudentAttendance[] = []
  await mockStudentAttendances(page.context(), saved)
  await page.context().route(checkInUrl, (route) => {
    const { code, session_id } = route.request().postDataJSON() as {
      code: string
      session_id?: string
    }
    received.push(code)
    const arrival = {
      ...adaMark,
      sessionId: session_id ?? adaMark.sessionId,
      checkedInAt: '2026-11-11T08:40:00+01:00'
    }
    saved[0] = arrival
    return route.fulfill({
      status: 201,
      json: arrival,
      headers: {
        'X-Atempo-CheckIn-Session': encodeURIComponent(arrival.sessionId),
        'X-Atempo-CheckIn-Date': arrival.date
      }
    })
  })
  return received
}

// Un navegador sin ventana no tiene cámara, y cuándo falla depende de la máquina.
// La prueba decide qué pasa: la cámara no llega a responder o el permiso está denegado.
async function useCamera(page: Page, answer: 'waiting' | 'denied'): Promise<void> {
  // La página ya está abierta y no se recarga: el cambio se hace en ella.
  await page.evaluate((cameraAnswer) => {
    Object.defineProperty(window, 'BarcodeDetector', { value: class {}, configurable: true })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: () =>
          cameraAnswer === 'denied'
            ? Promise.reject(new DOMException('Sin permiso', 'NotAllowedError'))
            : new Promise(() => {})
      },
      configurable: true
    })
  }, answer)
}

async function capture(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready)
  await expect(page).toHaveScreenshot(name, { animations: 'disabled', fullPage: true })
}

for (const theme of themes) {
  test.describe(`student screens in ${theme} at 390 px`, () => {
    test.beforeEach(async ({ context, page }) => {
      // Las capturas se hacen en macOS, como las de Electron: en Linux cambian las fuentes.
      test.skip(process.platform !== 'darwin', 'Las capturas de referencia son de macOS.')
      await mockStudentSession(context)
      await context.addInitScript((name) => {
        localStorage.setItem('atempo-student-theme', name)
      }, theme)
      await page.clock.setFixedTime(classMorning)
      // Con movimiento reducido, Tempito y el confeti se quedan quietos.
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/?demo=true')
    })

    test('login', async ({ page }) => {
      await expect(page.getByRole('heading', { level: 1, name: 'Hola de nuevo' })).toBeVisible()
      await capture(page, `web-student-login-${theme}-390.png`)
    })

    test('home, closed and with the account menu open', async ({ page }) => {
      await signIn(page, 'Entrar')
      await expect(page.getByRole('link', { name: 'Registrar asistencia' })).toBeVisible()
      await capture(page, `web-student-inicio-${theme}-390.png`)

      await page.getByLabel('Cuenta').click()
      await expect(page.getByRole('group', { name: 'Idioma' })).toBeVisible()
      await capture(page, `web-student-inicio-menu-${theme}-390.png`)
    })

    test('history', async ({ page }) => {
      await signIn(page, 'Entrar')
      await page.getByRole('link', { name: 'Resumen' }).click()
      await expect(page.getByRole('heading', { level: 1, name: 'Tu asistencia' })).toBeVisible()
      await expect(page.locator('table.panel-table tbody tr')).toHaveCount(7)
      await capture(page, `web-student-historial-${theme}-390.png`)
    })

    test('notice, with the calendar, with the time panel and its toast', async ({ page }) => {
      await signIn(page, 'Entrar')
      await page.getByRole('link', { name: 'Avisar' }).click()
      await expect(
        page.getByRole('heading', { level: 1, name: 'Avisa a tu profesor' })
      ).toBeVisible()
      await capture(page, `web-student-aviso-${theme}-390.png`)

      await page.locator('#dia').click()
      await expect(page.getByRole('dialog', { name: 'Elegir día' })).toBeVisible()
      await capture(page, `web-student-aviso-calendario-${theme}-390.png`)
      await page.keyboard.press('Escape')

      await page.getByRole('button', { name: 'Elegir hora' }).click()
      await expect(page.getByRole('dialog', { name: 'Elegir hora' })).toBeVisible()
      await capture(page, `web-student-aviso-hora-${theme}-390.png`)
      await page.keyboard.press('Escape')

      // El aviso se quita solo a los 4 segundos. Con el reloj parado se queda para la captura.
      await page.clock.install({ time: classMorning })
      await page.clock.pauseAt(classMorning)
      await page.locator('#hora-llegada').fill('09:30')
      await page.getByRole('button', { name: 'Enviar', exact: true }).click()
      await expect(page.getByRole('status')).toContainText('Gracias por avisar')
      await capture(page, `web-student-inicio-aviso-${theme}-390.png`)
    })

    test('scan, waiting for the camera and with the code', async ({ page }) => {
      await useCamera(page, 'waiting')
      await signIn(page, 'Entrar')
      await page.getByRole('link', { name: 'Registrar asistencia' }).click()
      await expect(page.getByRole('heading', { level: 1, name: 'Escanea el QR' })).toBeVisible()
      await capture(page, `web-student-escanear-${theme}-390.png`)

      await page.getByRole('button', { name: 'Escribir el código' }).click()
      await expect(page.getByRole('heading', { level: 1, name: 'Escribe el código' })).toBeVisible()
      await capture(page, `web-student-escanear-codigo-${theme}-390.png`)
    })

    test('scan without permission to use the camera', async ({ page }) => {
      await useCamera(page, 'denied')
      await signIn(page, 'Entrar')
      await page.getByRole('link', { name: 'Registrar asistencia' }).click()
      await expect(page.getByText('No hay permiso para usar la cámara')).toBeVisible()
      await capture(page, `web-student-escanear-sin-permiso-${theme}-390.png`)
    })

    test('check-in with a code from another class', async ({ page }) => {
      await signIn(page, 'Entrar')
      await expect(page.getByRole('link', { name: 'Resumen' })).toBeVisible()
      await page.goto('/student/check-in?code=OTRA-CLASE-0000-123456')
      await expect(
        page.getByRole('heading', { level: 1, name: 'Este QR no es de tu clase' })
      ).toBeVisible()
      await capture(page, `web-student-check-in-${theme}-390.png`)
    })

    test('registered', async ({ page }) => {
      await signIn(page, 'Entrar')
      await expect(page.getByRole('link', { name: 'Resumen' })).toBeVisible()
      await mockArrival(page)
      await page.goto('/student/check-in?code=ATEMPO-CLASE-1109-123456')
      await expect(page.getByRole('heading', { level: 1, name: 'Disfruta la clase' })).toBeVisible()
      await capture(page, `web-student-registrado-${theme}-390.png`)
    })
  })
}

const studentHistoryUrl = /\/api\/students\/me\/attendances$/
const adaMark: StudentAttendance = {
  sessionId: 'session-morning',
  date: '2026-11-11',
  checkedInAt: '2026-11-11T23:59:00Z',
  status: 'present'
}
const priorAbsence: StudentAttendance = {
  sessionId: 'session-previous',
  date: '2026-11-10',
  checkedInAt: null,
  status: 'absent'
}

function historyRows(page: Page): Locator {
  return page.getByRole('table').locator('tbody').getByRole('row')
}

const checkInUrl = /\/api\/check-ins$/
const qrPath = '/student/check-in?code=ATEMPO-CLASE-1109-'
const originalArrival = { ...adaMark, checkedInAt: '2026-11-11T08:42:00+01:00' }
const correctedArrival = { ...adaMark, checkedInAt: '2026-11-11T08:53:00+01:00' }
const adaEmail = 'ada.lopez@clase.test'
const replacementEmail = 'diego-molero@atempo.test'

async function cookieStudent(request: Request): Promise<string> {
  const cookie = (await request.headerValue('cookie')) ?? ''
  return /(?:^|;\s*)atempo_access=test-diego(?:;|$)/.test(cookie) ? replacementEmail : adaEmail
}

async function replaceStudentCookie(page: Page): Promise<void> {
  const context = page.context()
  await context.route(/\/api\/auth\/me$/, async (route) => {
    if ((await cookieStudent(route.request())) !== replacementEmail) return route.fallback()
    return route.fulfill({
      json: { email: replacementEmail, profile: 'student', person: null, demoStudent: true }
    })
  })
  await context.addCookies([
    {
      name: 'atempo_access',
      value: 'test-diego',
      url: new URL('/', page.url()).href,
      httpOnly: true
    }
  ])
}

async function signalStudentCookieChange(page: Page): Promise<void> {
  await page.evaluate(() => {
    const key = 'atempo-web-session-change'
    localStorage.setItem(key, 'switch')
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'switch' }))
  })
}

async function openStudentHome(page: Page, now = classMorning, demo = false): Promise<void> {
  await page.clock.setFixedTime(now)
  await page.goto(demo ? '/?demo=true' : '/')
  await page.locator('#email').fill(adaEmail)
  const password = page.locator('#password')
  await password.fill('auth0-password')
  await password.press('Enter')
  await expect(page.getByRole('link', { name: 'aTempo', exact: true })).toBeVisible()
}

async function changeStudentPath(page: Page, path: string): Promise<void> {
  // El QR aún no tiene controles mientras espera el POST. Cambia la ruta en el mismo documento.
  await page.evaluate((next) => window.history.pushState(window.history.state, '', next), path)
}

for (const method of ['manual code', 'QR link'] as const) {
  test(`late ${method} results cannot replace corrected attendance`, async ({ page, context }) => {
    await mockStudentSession(context)
    const firstArrival =
      method === 'manual code'
        ? { ...originalArrival, sessionId: openStudentClass.session_id }
        : originalArrival
    const secondArrival =
      method === 'manual code'
        ? { ...correctedArrival, sessionId: openStudentClass.session_id }
        : correctedArrival
    const headers = {
      'X-Atempo-CheckIn-Session': firstArrival.sessionId,
      'X-Atempo-CheckIn-Date': firstArrival.date
    }
    const firstPost = Promise.withResolvers<void>()
    const releasePost = Promise.withResolvers<void>()
    let rows: StudentAttendance[] = []
    await context.route(studentHistoryUrl, (route) =>
      route.fulfill({ json: rows, headers: studentHistoryHeaders() })
    )
    await context.route(checkInUrl, async (route) => {
      const { code } = route.request().postDataJSON() as { code: string }
      if (code === '123456') {
        firstPost.resolve()
        await releasePost.promise
        await route.fulfill({ status: 201, json: firstArrival, headers })
        return
      }
      expect(code).toBe('654321')
      await route.fulfill({ status: 201, json: secondArrival, headers })
    })

    async function submitCode(code: string): Promise<void> {
      if (method === 'QR link') {
        await changeStudentPath(page, qrPath + code)
        return
      }
      await changeStudentPath(page, '/student/scan?escribir=true')
      const input = page.locator('#codigo-clase')
      await page.getByLabel('Elige tu clase').selectOption(openStudentClass.session_id)
      await input.fill(code)
      await input.press('Enter')
    }

    try {
      await openStudentHome(page)
      await submitCode('123456')
      await firstPost.promise
      if (method === 'QR link') {
        await changeStudentPath(page, '/student/dashboard')
      } else {
        await page.getByRole('link', { name: 'Cerrar', exact: true }).click()
      }
      await expect(page).toHaveURL(/\/student\/dashboard$/)
      rows = [secondArrival]
      await submitCode('654321')
      await expect(page).toHaveURL(/\/student\/registered(?:\?|$)/)
      await expect(page.getByText('08:53', { exact: true })).toBeVisible()
      await page.getByRole('link', { name: 'Volver al inicio', exact: true }).click()
      await page.getByRole('link', { name: 'Resumen', exact: true }).click()
      await expect(historyRows(page)).toHaveCount(1)
      await expect(historyRows(page).first()).toContainText('08:53')

      const refreshed = page.waitForResponse(
        (response) => studentHistoryUrl.test(response.url()) && response.ok()
      )
      releasePost.resolve()
      expect(await (await refreshed).json()).toEqual([secondArrival])
      await expect(page).toHaveURL(/\/student\/history$/)
      await expect(historyRows(page).first()).toContainText('08:53')
      await expect(page.getByText('08:42', { exact: true })).toHaveCount(0)
      await expect(page.getByRole('alert')).toHaveCount(0)
    } finally {
      releasePost.resolve()
    }
  })
}

for (const correction of ['updated', 'removed'] as const) {
  test(`keeps a confirmed arrival until history reconciles the confirmed class (${correction})`, async ({
    page,
    context
  }) => {
    await mockStudentSession(context, undefined, { demoStudent: true })
    const anotherClass: StudentAttendance = {
      ...adaMark,
      sessionId: 'session-afternoon',
      checkedInAt: '2026-11-11T09:13:00+01:00'
    }
    let posts = 0
    let historyAvailable = false
    await context.route(studentHistoryUrl, (route) => {
      if (posts > 0 && !historyAvailable) return route.fulfill({ status: 503, json: {} })
      const rows = posts > 0 ? [anotherClass] : []
      if (posts > 0 && correction === 'updated') rows.push(correctedArrival)
      return route.fulfill({ json: rows, headers: studentHistoryHeaders() })
    })
    await context.route(checkInUrl, (route) => {
      posts += 1
      return route.fulfill({
        status: 201,
        json: originalArrival,
        headers: { 'X-Atempo-CheckIn-Session': encodeURIComponent(originalArrival.sessionId) }
      })
    })
    await openStudentHome(page, classMorning, true)
    const failedHistory = page.waitForResponse(
      (response) => studentHistoryUrl.test(response.url()) && response.status() === 503
    )
    await changeStudentPath(page, qrPath + '123456')
    await expect(page).toHaveURL(/\/student\/registered$/)
    await expect(page.getByText('08:42', { exact: true })).toBeVisible()
    await failedHistory
    await page.getByRole('link', { name: 'Volver al inicio', exact: true }).click()
    const home = page.getByRole('main')
    await expect(home).toContainText('08:42')
    const register = page.getByRole('link', { name: 'Registrar asistencia', exact: true })
    await expect(register).toHaveCount(0)

    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('No hemos podido cargar tu asistencia')
    await expect(historyRows(page)).toHaveCount(0)
    historyAvailable = true
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
    await expect(historyRows(page).first()).toContainText('09:13')
    if (correction === 'updated') {
      await expect(historyRows(page).nth(1)).toContainText('08:53')
    } else {
      await expect(historyRows(page)).toHaveCount(1)
    }
    await page.getByRole('link', { name: 'aTempo', exact: true }).click()
    if (correction === 'updated') {
      await expect(home).toContainText('08:53')
    } else {
      await expect(register).toBeVisible()
    }
    await expect(home).not.toContainText('08:42')
    await expect(home).not.toContainText('09:13')
    expect(posts).toBe(1)
  })
}

for (const correction of ['updated', 'removed'] as const) {
  test(`reconciles the scheduled class when the check-in UTC date is the previous day (${correction})`, async ({
    page,
    context
  }) => {
    await mockStudentSession(context, undefined, { demoStudent: true })
    const confirmedClass = { ...adaMark, checkedInAt: '2026-11-10T23:30:00Z' }
    const otherClass: StudentAttendance = {
      ...adaMark,
      sessionId: 'session-afternoon',
      checkedInAt: '2026-11-11T09:13:00+01:00'
    }
    const correctedClass = { ...confirmedClass, checkedInAt: '2026-11-10T23:28:00Z' }
    const afterCheckIn = correction === 'updated' ? [otherClass, correctedClass] : [otherClass]
    const releaseHistory = Promise.withResolvers<void>()
    let posts = 0
    await context.route(studentHistoryUrl, async (route) => {
      if (posts === 0) return route.fulfill({ json: [], headers: studentHistoryHeaders() })
      await releaseHistory.promise
      return route.fulfill({ json: afterCheckIn, headers: studentHistoryHeaders() })
    })
    await context.route(checkInUrl, (route) => {
      posts += 1
      return route.fulfill({
        status: 201,
        json: {
          studentId: 'student-ada-lopez',
          name: 'Ada López',
          status: confirmedClass.status,
          checkedInAt: confirmedClass.checkedInAt,
          updatedBy: 'student-ada-lopez',
          updatedAt: confirmedClass.checkedInAt,
          reason: null
        },
        headers: {
          'X-Atempo-CheckIn-Session': encodeURIComponent(confirmedClass.sessionId),
          'X-Atempo-CheckIn-Date': confirmedClass.date
        }
      })
    })

    await openStudentHome(page, new Date('2026-11-11T00:30:00+01:00'), true)
    try {
      await changeStudentPath(page, qrPath + '123456')
      await expect(page.getByText('23:30', { exact: true })).toBeVisible()
      await page.getByRole('link', { name: 'Volver al inicio', exact: true }).click()
      releaseHistory.resolve()

      await page.getByRole('link', { name: 'Resumen', exact: true }).click()
      await expect(historyRows(page)).toHaveCount(afterCheckIn.length)
      await expect(historyRows(page).first()).toContainText('09:13')
      if (correction === 'updated') {
        await expect(historyRows(page).nth(1)).toContainText('23:28')
      }

      await page.getByRole('link', { name: 'aTempo', exact: true }).click()
      const home = page.getByRole('main')
      const register = page.getByRole('link', { name: 'Registrar asistencia', exact: true })
      if (correction === 'updated') {
        await expect(home).toContainText('23:28')
        await expect(register).toHaveCount(0)
      } else {
        await expect(register).toBeVisible()
      }
      await expect(home).not.toContainText('23:30')
      await expect(home).not.toContainText('09:13')
      expect(posts).toBe(1)
    } finally {
      releaseHistory.resolve()
    }
  })
}

for (const restore of ['same session', 'different account'] as const) {
  test(`hides the check-in while verifying a restored page (${restore})`, async ({
    page,
    context
  }) => {
    await mockStudentSession(context, undefined, { demoStudent: true })
    let posts = 0
    await context.route(studentHistoryUrl, async (route) => {
      const email = await cookieStudent(route.request())
      if (posts > 0 && email === adaEmail) return route.fulfill({ status: 503, json: {} })
      return route.fulfill({ json: [], headers: studentHistoryHeaders(email) })
    })
    await context.route(checkInUrl, (route) => {
      posts += 1
      return route.fulfill({
        status: 201,
        json: originalArrival,
        headers: { 'X-Atempo-CheckIn-Session': encodeURIComponent(originalArrival.sessionId) }
      })
    })
    const verificationStarted = Promise.withResolvers<void>()
    const releaseVerification = Promise.withResolvers<void>()
    try {
      await openStudentHome(page, classMorning, true)
      const failedHistory = page.waitForResponse(
        (response) => studentHistoryUrl.test(response.url()) && response.status() === 503
      )
      await changeStudentPath(page, qrPath + '123456')
      await expect(page).toHaveURL(/\/student\/registered$/)
      await failedHistory
      await page.getByRole('link', { name: 'Volver al inicio', exact: true }).click()
      const home = page.getByRole('main')
      const register = page.getByRole('link', { name: 'Registrar asistencia', exact: true })
      await expect(home).toContainText('08:42')

      if (restore === 'different account') await replaceStudentCookie(page)
      await page.route(/\/api\/auth\/me$/, async (route) => {
        verificationStarted.resolve()
        await releaseVerification.promise
        await route.fallback()
      })
      // Activa el manejador de la restauración de un documento ya cargado.
      await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      })
      await verificationStarted.promise
      await expect(page.getByRole('status')).toBeVisible()
      await expect(page.getByText('08:42', { exact: true })).toHaveCount(0)
      await expect(page.getByLabel('Cuenta', { exact: true })).toHaveCount(0)

      const restoredHistory = page.waitForResponse(
        (response) =>
          studentHistoryUrl.test(response.url()) &&
          response.status() === (restore === 'same session' ? 503 : 200)
      )
      releaseVerification.resolve()
      await restoredHistory
      if (restore === 'same session') {
        await expect(home).toContainText('08:42')
        await expect(register).toHaveCount(0)
      } else {
        await expect(home.getByRole('heading', { level: 1 })).toContainText(replacementEmail)
        await expect(register).toBeVisible()
        await expect(home).not.toContainText('08:42')
      }
      expect(posts).toBe(1)
    } finally {
      releaseVerification.resolve()
    }
  })
}

for (const correction of ['updated', 'removed'] as const) {
  test(`open confirmation follows the reconciled attendance (${correction})`, async ({
    page,
    context
  }) => {
    await mockStudentSession(context)
    const firstRead = Promise.withResolvers<void>()
    const releaseRead = Promise.withResolvers<void>()
    const confirmedMark = { ...originalArrival, sessionId: 'session:morning' }
    const anotherClass = {
      ...adaMark,
      sessionId: 'session-afternoon',
      checkedInAt: '2026-11-11T09:13:00+01:00'
    }
    let posts = 0
    let readsAfterPost = 0
    await context.route(studentHistoryUrl, async (route) => {
      if (posts > 0 && ++readsAfterPost === 1) {
        firstRead.resolve()
        await releaseRead.promise
        return route.fulfill({ status: 503, json: {} })
      }
      const rows = posts > 0 ? [anotherClass] : []
      if (posts > 0 && correction === 'updated') {
        rows.push({ ...correctedArrival, sessionId: confirmedMark.sessionId })
      }
      return route.fulfill({ json: rows, headers: studentHistoryHeaders() })
    })
    await context.route(checkInUrl, (route) => {
      posts += 1
      return route.fulfill({
        status: 201,
        json: confirmedMark,
        headers: { 'X-Atempo-CheckIn-Session': encodeURIComponent(confirmedMark.sessionId) }
      })
    })
    try {
      await openStudentHome(page)
      await changeStudentPath(page, qrPath + '123456')
      await firstRead.promise
      await expect(page).toHaveURL(/\/student\/registered$/)
      const receipt = page.getByText('08:42', { exact: true })
      await expect(receipt).toBeVisible()
      releaseRead.resolve()

      const historyStorePath = '/src/student/history/studentAttendancesStore.ts'
      await expect
        .poll(() =>
          page.evaluate(async (path) => {
            const store: typeof import('../../web/src/student/history/studentAttendancesStore') =
              await import(path)
            return store.useStudentAttendancesStore.getState().status
          }, historyStorePath)
        )
        .toBe('error')
      await expect(receipt).toBeVisible()

      // Repite la lectura sin desmontar la confirmación.
      await page.evaluate(async (path) => {
        const store: typeof import('../../web/src/student/history/studentAttendancesStore') =
          await import(path)
        await store.useStudentAttendancesStore.getState().loadAttendances()
      }, historyStorePath)
      if (correction === 'updated') {
        await expect(page).toHaveURL(/\/student\/registered$/)
        await expect(page.getByText('08:53', { exact: true })).toBeVisible()
        await expect(page.getByText('09:13', { exact: true })).toHaveCount(0)
      } else {
        await expect(page).toHaveURL(/\/student\/dashboard$/)
        await expect(page.getByRole('link', { name: 'Resumen', exact: true })).toBeVisible()
      }
      await expect(receipt).toHaveCount(0)
      expect(posts).toBe(1)
    } finally {
      releaseRead.resolve()
    }
  })
}

for (const correction of ['updated', 'removed'] as const) {
  test(`restored confirmation follows the same attendance (${correction})`, async ({
    page,
    context
  }) => {
    await mockStudentSession(context)
    const confirmedMark = { ...originalArrival, sessionId: 'session:morning' }
    const otherClass = {
      ...adaMark,
      sessionId: 'session-afternoon',
      checkedInAt: '2026-11-11T09:13:00+01:00'
    }
    let posts = 0
    let historyAvailable = false
    await context.route(studentHistoryUrl, (route) => {
      if (posts === 0) return route.fulfill({ json: [], headers: studentHistoryHeaders() })
      if (!historyAvailable) return route.fulfill({ status: 503, json: {} })
      const rows = [otherClass]
      if (correction === 'updated') {
        rows.push({ ...correctedArrival, sessionId: confirmedMark.sessionId })
      }
      return route.fulfill({ json: rows, headers: studentHistoryHeaders() })
    })
    await context.route(checkInUrl, (route) => {
      posts += 1
      return route.fulfill({
        status: 201,
        json: confirmedMark,
        headers: {
          'X-Atempo-CheckIn-Session': encodeURIComponent(confirmedMark.sessionId),
          'X-Atempo-CheckIn-Date': confirmedMark.date
        }
      })
    })
    await openStudentHome(page, classMorning, true)
    const failedHistory = page.waitForResponse(
      (response) => studentHistoryUrl.test(response.url()) && response.status() === 503
    )
    await changeStudentPath(page, qrPath + '123456')
    await expect(page).toHaveURL(/\/student\/registered$/)
    const failed = await failedHistory
    await failed.finished()
    const receipt = page.getByText('08:42', { exact: true })
    await expect(receipt).toBeVisible()

    const verificationStarted = Promise.withResolvers<void>()
    const releaseVerification = Promise.withResolvers<void>()
    await page.route(/\/api\/auth\/me$/, async (route) => {
      verificationStarted.resolve()
      await releaseVerification.promise
      await route.fallback()
    })
    try {
      historyAvailable = true
      const reconciledHistory = page.waitForResponse(
        (response) => studentHistoryUrl.test(response.url()) && response.ok()
      )
      // Repite el evento que emite Atrás al restaurar este documento en memoria.
      await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      })
      await verificationStarted.promise
      await expect(page.getByRole('status')).toBeVisible()
      await expect(receipt).toHaveCount(0)
      releaseVerification.resolve()
      await reconciledHistory
      if (correction === 'updated') {
        await expect(page).toHaveURL(/\/student\/registered$/)
        await expect(page.getByText('08:53', { exact: true })).toBeVisible()
      } else {
        await expect(page).toHaveURL(/\/student\/dashboard$/)
        await expect(page.getByRole('link', { name: 'Resumen', exact: true })).toBeVisible()
      }
      await expect(page.getByText('09:13', { exact: true })).toHaveCount(0)
      if (correction === 'removed') {
        // Una visita independiente usa la marca de hoy sin la referencia de la visita anterior.
        await changeStudentPath(page, '/student/registered')
        await expect(page).toHaveURL(/\/student\/registered$/)
        await expect(page.getByText('09:13', { exact: true })).toBeVisible()
        await expect(receipt).toHaveCount(0)
      }
      expect(posts).toBe(1)
    } finally {
      releaseVerification.resolve()
    }
  })
}

for (const correction of ['updated', 'removed'] as const) {
  test(`restored reconciled confirmation can retry after a history outage (${correction})`, async ({
    page,
    context
  }) => {
    await mockStudentSession(context)
    const otherClass = {
      ...adaMark,
      sessionId: 'session-afternoon',
      checkedInAt: '2026-11-11T09:13:00+01:00'
    }
    let posts = 0
    let historyState: 'confirmed' | 'unavailable' | 'recovered' = 'confirmed'
    await context.route(studentHistoryUrl, (route) => {
      if (historyState === 'unavailable') return route.fulfill({ status: 503, json: {} })
      const rows = posts > 0 ? [otherClass] : []
      if (posts > 0 && historyState === 'confirmed') rows.push(correctedArrival)
      if (historyState === 'recovered' && correction === 'updated') {
        rows.push({ ...correctedArrival, checkedInAt: '2026-11-11T08:58:00+01:00' })
      }
      return route.fulfill({ json: rows, headers: studentHistoryHeaders() })
    })
    await context.route(checkInUrl, (route) => {
      posts += 1
      return route.fulfill({
        status: 201,
        json: originalArrival,
        headers: {
          'X-Atempo-CheckIn-Session': encodeURIComponent(originalArrival.sessionId),
          'X-Atempo-CheckIn-Date': originalArrival.date
        }
      })
    })
    await openStudentHome(page)
    await changeStudentPath(page, qrPath + '123456')
    await expect(page).toHaveURL(/\/student\/registered$/)
    // Esta hora viene del primer historial válido, que ya sustituyó el comprobante.
    await expect(page.getByText('08:53', { exact: true })).toBeVisible()
    await expect(page.getByText('08:42', { exact: true })).toHaveCount(0)

    historyState = 'unavailable'
    const sessionRead = page.waitForResponse('**/api/auth/me')
    const failedHistory = page.waitForResponse(
      (response) => studentHistoryUrl.test(response.url()) && response.status() === 503
    )
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    expect(await (await sessionRead).json()).toMatchObject({ email: adaEmail, profile: 'student' })
    await failedHistory
    const retry = page.getByRole('button', { name: 'Reintentar', exact: true })
    await expect(retry).toBeVisible()
    await expect(page).toHaveURL(/\/student\/registered$/)
    await expect(page.getByText('09:13', { exact: true })).toHaveCount(0)

    historyState = 'recovered'
    await retry.click()
    if (correction === 'updated') {
      await expect(page).toHaveURL(/\/student\/registered$/)
      await expect(page.getByText('08:58', { exact: true })).toBeVisible()
    } else {
      await expect(page).toHaveURL(/\/student\/dashboard$/)
      await expect(page.getByRole('link', { name: 'Resumen', exact: true })).toBeVisible()
    }
    await expect(page.getByText('08:53', { exact: true })).toHaveCount(0)
    await expect(page.getByText('09:13', { exact: true })).toHaveCount(0)
    expect(posts).toBe(1)
  })
}

for (const logoutResult of ['rejected', 'confirmed', 'account changed'] as const) {
  test(`settles an accepted check-in after pending logout (${logoutResult})`, async ({
    page,
    context
  }) => {
    await mockStudentSession(context, undefined, { demoStudent: true })
    const postStarted = Promise.withResolvers<void>()
    const releasePost = Promise.withResolvers<void>()
    const logoutStarted = Promise.withResolvers<void>()
    const releaseLogout = Promise.withResolvers<void>()
    const deferredReadStarted = Promise.withResolvers<void>()
    const releaseDeferredRead = Promise.withResolvers<void>()
    const readsAfterPost: string[] = []
    let posts = 0
    const status = logoutResult === 'rejected' ? 200 : 201
    await context.route(studentHistoryUrl, async (route) => {
      const email = await cookieStudent(route.request())
      if (posts > 0) {
        readsAfterPost.push(email)
        if (logoutResult === 'rejected') {
          deferredReadStarted.resolve()
          await releaseDeferredRead.promise
        }
      }
      const rows = email === adaEmail && posts > 0 ? [correctedArrival] : []
      return route.fulfill({ json: rows, headers: studentHistoryHeaders(email) })
    })
    await context.route(checkInUrl, async (route) => {
      posts += 1
      postStarted.resolve()
      await releasePost.promise
      await route.fulfill({ status, json: originalArrival })
    })
    await context.route(/\/api\/auth\/logout$/, async (route) => {
      logoutStarted.resolve()
      await releaseLogout.promise
      if (logoutResult === 'confirmed') return route.fallback()
      return route.fulfill({ status: 503, json: {} })
    })
    try {
      const initialHistory = page.waitForResponse((response) =>
        studentHistoryUrl.test(response.url())
      )
      await openStudentHome(page, classMorning, true)
      await initialHistory
      await changeStudentPath(page, '/student/scan?escribir=true')
      const code = page.getByLabel('Código de la clase', { exact: true })
      await code.fill('123456')
      await code.press('Enter')
      await postStarted.promise
      await page.getByRole('link', { name: 'Cerrar', exact: true }).click()
      const account = page.getByLabel('Cuenta', { exact: true })
      await account.click()
      await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
      await logoutStarted.promise

      const accepted = page.waitForResponse((response) => checkInUrl.test(response.url()))
      releasePost.resolve()
      const response = await accepted
      expect(response.status()).toBe(status)
      await response.finished()
      await account.click()
      await expect(page.getByRole('button', { name: /Cerrando sesión/ })).toBeDisabled()
      await expect(page).toHaveURL(/\/student\/dashboard$/)
      const register = page.getByRole('link', { name: 'Registrar asistencia' })
      await expect(register).toBeVisible()
      await expect(page.getByRole('status')).toHaveCount(0)
      expect(readsAfterPost).toEqual([])

      if (logoutResult === 'account changed') {
        await replaceStudentCookie(page)
        await signalStudentCookieChange(page)
        await expect(account).toHaveCount(0)
      }
      releaseLogout.resolve()
      if (logoutResult === 'rejected') {
        await expect(page.getByRole('alert')).toContainText('No se pudo cerrar la sesión')
        await deferredReadStarted.promise
        await expect(register).toBeVisible()
        await expect(page.getByRole('status')).toHaveCount(0)
        releaseDeferredRead.resolve()
        await expect(page.getByRole('main')).toContainText('08:53')
        expect(readsAfterPost).toEqual([adaEmail])
      } else if (logoutResult === 'confirmed') {
        await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
        expect(readsAfterPost).toEqual([])
      } else {
        await expect(page.getByRole('heading', { level: 1 })).toContainText(replacementEmail)
        await expect(register).toBeVisible()
        await expect.poll(() => readsAfterPost).toEqual([replacementEmail])
      }
      await expect(page.getByText('08:42', { exact: true })).toHaveCount(0)
      expect(posts).toBe(1)
    } finally {
      releasePost.resolve()
      releaseLogout.resolve()
      releaseDeferredRead.resolve()
    }
  })
}

for (const rehydrateOn of ['409 response', 'session signal'] as const) {
  test(`check-in rehydrates after the cookie changes via ${rehydrateOn} without repeating the POST`, async ({
    page,
    context
  }) => {
    await mockStudentSession(context)
    const releaseResponse = Promise.withResolvers<void>()
    const postedStudents: (string | undefined)[] = []
    await context.route(studentHistoryUrl, async (route) => {
      const email = await cookieStudent(route.request())
      return route.fulfill({ json: [], headers: studentHistoryHeaders(email) })
    })
    await context.route(checkInUrl, async (route) => {
      postedStudents.push(route.request().headers()['x-atempo-expected-student'])
      await releaseResponse.promise
      return route.fulfill({ status: 409, json: { code: 'WEB_SESSION_CHANGED' } })
    })
    try {
      await openStudentHome(page)
      await replaceStudentCookie(page)
      const heading = page.getByRole('heading', { level: 1 })
      await expect(heading).toContainText('Ada')

      const posted = page.waitForRequest((request) => checkInUrl.test(request.url()))
      const conflict = page.waitForResponse(
        (response) => checkInUrl.test(response.url()) && response.status() === 409
      )
      await changeStudentPath(page, qrPath + '123456')
      const request = await posted
      expect(await request.headerValue('x-atempo-expected-student')).toBe(
        encodeURIComponent(adaEmail)
      )
      expect(await cookieStudent(request)).toBe(replacementEmail)
      if (rehydrateOn === 'session signal') {
        await context.route('**/api/auth/check-in-session', (route) =>
          route.fulfill({
            json: { email: replacementEmail, profile: 'student', person: null, demoStudent: true }
          })
        )
        await signalStudentCookieChange(page)
        await expect(heading).toHaveText('No se ha podido registrar')
        expect(postedStudents).toEqual([encodeURIComponent(adaEmail)])
      }
      releaseResponse.resolve()
      await conflict
      await expect(heading).toHaveText('No se ha podido registrar')
      await expect(
        page.getByText('La cuenta cambió durante el fichaje.', { exact: false })
      ).toBeVisible()
      await page.getByRole('link', { name: 'Volver al inicio', exact: true }).click()
      await expect(page).toHaveURL(/\/student\/dashboard$/)
      await expect(heading).toContainText(replacementEmail)
      await expect(page.getByRole('link', { name: 'Registrar asistencia' })).toBeVisible()
      await expect(page.getByRole('status')).toHaveCount(0)
      await expect(page.getByRole('alert')).toHaveCount(0)
      expect(postedStudents).toEqual([encodeURIComponent(adaEmail)])
    } finally {
      releaseResponse.resolve()
    }
  })
}

test('reads a mixed timestamp history', async ({ context, page }) => {
  await mockStudentSession(context)
  await context.route(studentHistoryUrl, (route) =>
    route.fulfill({ json: mixedTimestampHistory, headers: studentHistoryHeaders() })
  )
  await openStudentHome(page)
  await page.getByRole('link', { name: 'Resumen', exact: true }).click()
  const rows = historyRows(page)
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText(/11.*nov.*08:42.*Presente/i)
  await expect(rows.nth(1)).toContainText(/10.*nov.*23:59.*Tarde/i)
  await expect(rows.nth(2)).toContainText(/9.*nov.*—.*Ausente/i)
})

test('recovers from invalid attendance timestamps', async ({ context, page }) => {
  await mockStudentSession(context)
  let rows: StudentAttendance[] = []
  await context.route(studentHistoryUrl, (route) =>
    route.fulfill({ json: rows, headers: studentHistoryHeaders() })
  )
  await openStudentHome(page)
  for (const checkedInAt of invalidAttendanceTimestamps) {
    rows = [{ ...adaMark, checkedInAt }]
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('No hemos podido cargar tu asistencia')
    await expect(historyRows(page)).toHaveCount(0)
    rows = [adaMark]
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
    await expect(historyRows(page).first()).toContainText('23:59')
    await page.getByRole('link', { name: 'aTempo', exact: true }).click()
  }
})

test('confirmed check-in appears in history after reload and in a new browser session', async ({
  page,
  context,
  browser,
  baseURL
}) => {
  const secondClass: StudentAttendance = {
    ...adaMark,
    sessionId: 'session-afternoon',
    checkedInAt: '2026-11-11T18:24:00+01:00',
    status: 'late'
  }
  let history = [secondClass, priorAbsence]
  const readHistory = async (target: typeof context): Promise<void> => {
    await mockStudentSession(target)
    await target.route(studentHistoryUrl, (route) =>
      route.fulfill({ json: history, headers: studentHistoryHeaders() })
    )
  }
  await readHistory(context)
  await context.route(/\/api\/check-ins$/, (route) => {
    const alreadySaved = history.some(({ sessionId }) => sessionId === adaMark.sessionId)
    if (!alreadySaved) history = [secondClass, adaMark, priorAbsence]
    return route.fulfill({
      status: alreadySaved ? 200 : 201,
      json: adaMark,
      headers: { 'X-Atempo-CheckIn-Session': encodeURIComponent(adaMark.sessionId) }
    })
  })
  await page.goto('/')
  await signIn(page, 'Entrar')
  await expect(page.getByRole('link', { name: 'Resumen' })).toBeVisible()
  await page.goto('/student/check-in?code=ATEMPO-CLASE-1109-123456')
  await expect(page.getByRole('heading', { name: 'Disfruta la clase', exact: true })).toBeVisible()
  await expect(page.getByText('23:59', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Volver al inicio', exact: true }).click()
  await page.getByRole('link', { name: 'Resumen', exact: true }).click()

  async function expectHistory(target: Page): Promise<void> {
    const rows = historyRows(target)
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0).getByRole('cell').first()).toContainText(/11.*nov/i)
    await expect(rows.nth(0)).toContainText(/18:24.*Tarde/)
    await expect(rows.nth(1).getByRole('cell').first()).toContainText(/11.*nov/i)
    await expect(rows.nth(1)).toContainText(/23:59.*Presente/)
    await expect(rows.nth(2).getByRole('cell').first()).toContainText(/10.*nov/i)
    await expect(rows.nth(2)).toContainText(/—.*Ausente/)
  }

  await expectHistory(page)
  await page.reload()
  await expectHistory(page)
  const separateBrowser = await browser.newContext({
    baseURL,
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid'
  })
  try {
    await readHistory(separateBrowser)
    const anotherPage = await separateBrowser.newPage()
    await anotherPage.goto('/')
    await signIn(anotherPage, 'Entrar')
    await anotherPage.getByRole('link', { name: 'Resumen', exact: true }).click()
    await expectHistory(anotherPage)
  } finally {
    await separateBrowser.close()
  }
})

test('student history distinguishes a delayed response, an empty list, and a retriable failure', async ({
  page,
  context
}) => {
  await mockStudentSession(context)
  let status = 200
  let rows: StudentAttendance[] = []
  const firstRead = Promise.withResolvers<void>()
  await context.route(studentHistoryUrl, async (route) => {
    await firstRead.promise
    await route.fulfill({ status, json: rows, headers: studentHistoryHeaders() })
  })
  try {
    await page.goto('/')
    await signIn(page, 'Entrar')
    await page.getByRole('link', { name: 'Resumen', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Cargando tu asistencia')
  } finally {
    firstRead.resolve()
  }
  await expect(page.getByText('Aún no tienes clases.', { exact: false })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  status = 503
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('No hemos podido cargar tu asistencia')
  await expect(page.getByText('Aún no tienes clases.', { exact: false })).toHaveCount(0)
  status = 200
  rows = [adaMark]
  await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
  await expect(historyRows(page)).toHaveCount(1)
  await expect(historyRows(page).first()).toContainText(/23:59.*Presente/)
})

test('student history discards a late response from the signed-out account and clears on expiry', async ({
  page,
  context
}) => {
  const ada = 'ada.lopez@clase.test'
  const people = {
    [ada]: activeStudentPerson(ada, 'Ada', 'López'),
    [replacementEmail]: activeStudentPerson(replacementEmail, 'Diego', 'Molero')
  }
  let email: string | null = null
  let holdAdaRead = false
  let expiredAccess = false
  let refreshAttempts = 0
  const oldRead = Promise.withResolvers<void>()
  const releaseOldRead = Promise.withResolvers<void>()
  const oldReadFinished = Promise.withResolvers<void>()
  await context.route('**/api/students/me/notices', (route) =>
    route.fulfill({ json: [], headers: studentHistoryHeaders(email ?? ada) })
  )
  await context.route('**/api/students/me/next-scheduled-session?*', (route) =>
    route.fulfill({ json: { session: null, open_sessions: [] } })
  )
  await context.route(/\/api\/auth\/(login|me|refresh|logout)$/, (route) => {
    const operation = new URL(route.request().url()).pathname.split('/').pop()
    if (operation === 'login') email = route.request().postDataJSON().email
    if (operation === 'logout') {
      email = null
      return route.fulfill({ json: { success: true } })
    }
    if (operation === 'refresh') {
      refreshAttempts += 1
      expiredAccess = false
    }
    return email === null || expiredAccess
      ? route.fulfill({ status: 401, json: {} })
      : route.fulfill({
          json: {
            email,
            profile: 'student',
            person: email === ada ? people[ada] : people[replacementEmail]
          }
        })
  })
  await context.route(studentHistoryUrl, async (route) => {
    if (email === null || expiredAccess) return route.fulfill({ status: 401, json: {} })
    if (email === ada && holdAdaRead) {
      oldRead.resolve()
      await releaseOldRead.promise
      try {
        await route.fulfill({ json: [adaMark], headers: studentHistoryHeaders(ada) })
      } finally {
        oldReadFinished.resolve()
      }
      return
    }
    return route.fulfill({
      json: email === ada ? [adaMark] : [priorAbsence],
      headers: studentHistoryHeaders(email)
    })
  })
  try {
    await page.goto('/')
    await signIn(page, 'Entrar')
    const summary = page.getByRole('link', { name: 'Resumen', exact: true })
    await summary.click()
    await expect(historyRows(page).first()).toContainText('23:59')
    await page.getByRole('link', { name: 'aTempo', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ada')
    holdAdaRead = true
    await summary.click()
    await oldRead.promise

    await page.getByLabel('Cuenta', { exact: true }).click()
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click()
    await page.locator('#email').fill('diego-molero@atempo.test')
    await page.locator('#password').fill('auth0-password')
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await summary.click()
    await expect(historyRows(page)).toHaveCount(1)
    releaseOldRead.resolve()
    await oldReadFinished.promise
    await expect(historyRows(page).first()).toContainText(/—.*Ausente/)
    await expect(page.getByText('23:59', { exact: true })).toHaveCount(0)

    const previousRefreshAttempts = refreshAttempts
    expiredAccess = true
    await page.getByRole('link', { name: 'aTempo', exact: true }).click()
    await summary.click()
    await expect(historyRows(page).first()).toContainText(/—.*Ausente/)
    expect(refreshAttempts - previousRefreshAttempts).toBe(1)

    email = null
    await page.getByRole('link', { name: 'aTempo', exact: true }).click()
    await summary.click()
    await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
    expect(refreshAttempts - previousRefreshAttempts).toBe(2)
    await expect(historyRows(page)).toHaveCount(0)
  } finally {
    releaseOldRead.resolve()
  }
})

const legacyStudentAccounts = JSON.stringify([
  {
    email: 'ada.lopez@clase.test',
    name: 'Ada López',
    history: [{ date: '2026-11-11', arrival: '18:47', status: 'presente' }]
  },
  { email: 'bea.prueba@clase.test', name: 'Bea Prueba', history: [] }
])

async function seedLegacyStudentAccounts(page: Page, failure?: 'read' | 'write'): Promise<void> {
  await page.addInitScript(
    ({ key, accounts, failure }) => {
      localStorage.setItem(key, accounts)
      if (failure === 'read') {
        const getItem = Storage.prototype.getItem
        Storage.prototype.getItem = function (this: Storage, itemKey: string): string | null {
          if (this === localStorage) throw new DOMException('Fallo de lectura')
          return getItem.call(this, itemKey)
        }
      }
      if (failure === 'write') {
        const setItem = Storage.prototype.setItem
        Storage.prototype.setItem = function (this: Storage, itemKey: string, value: string): void {
          if (this === localStorage && itemKey === key) throw new DOMException('Fallo de escritura')
          setItem.call(this, itemKey, value)
        }
      }
    },
    { key: storageKeys.accounts, accounts: legacyStudentAccounts, failure }
  )
}

test.describe('server attendance when local storage is unavailable', () => {
  for (const failure of ['read', 'write'] as const) {
    test(`confirms check-in and keeps server history when local storage cannot ${failure}`, async ({
      context,
      page
    }) => {
      await mockStudentSession(context)
      await seedLegacyStudentAccounts(page, failure)
      await page.clock.setFixedTime(classMorning)
      const savedMark = { ...adaMark, checkedInAt: '2026-11-11T08:42:00Z' }
      let checkedIn = false
      await page.route(studentHistoryUrl, (route) =>
        route.fulfill({ json: checkedIn ? [savedMark] : [], headers: studentHistoryHeaders() })
      )
      await page.route('**/api/check-ins', async (route) => {
        checkedIn = true
        await route.fulfill({ status: 201, json: savedMark })
      })

      await page.goto('/')
      await signIn(page, 'Entrar')
      await expect(page.getByRole('link', { name: 'Resumen' })).toBeVisible()
      await page.goto('/student/check-in?code=ATEMPO-CLASE-1109-123456')
      await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
      await expect(page.getByText('08:42', { exact: true })).toBeVisible()
      await page.goto('/student/history')
      await expect(historyRows(page)).toHaveCount(1)
      await expect(historyRows(page).first()).toContainText('08:42')
      await expect(page.getByText('18:47', { exact: true })).toHaveCount(0)
      expect(await page.evaluate((key) => localStorage[key], storageKeys.accounts)).toBe(
        legacyStudentAccounts
      )
    })
  }

  test('requires a student session while local storage reads fail', async ({ context, page }) => {
    await mockStudentSession(context)
    await seedLegacyStudentAccounts(page, 'read')
    await page.goto('/student/history')
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
    await expect(historyRows(page)).toHaveCount(0)
  })
})

const noticeReason = 'Motivo del aviso de prueba'
const noticesUrl = /\/api\/students\/me\/notices$/
const dashboardUrl = /\/student\/dashboard$/
const noticeFormUrl = /\/student\/notice$/

async function submitNotice(page: Page, kind: NoticeKind, reason = noticeReason): Promise<void> {
  await page.getByRole('link', { name: 'Avisar' }).click()
  if (kind === 'absence') {
    await page.getByRole('button', { name: 'No puedo ir' }).click()
  } else {
    await page.locator('#hora-llegada').fill('09:30')
  }
  await page.getByRole('textbox', { name: /Quieres contar por qué/ }).fill(reason)
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
}

function sendButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Enviar', exact: true })
}

async function failingPosts(context: BrowserContext, status: number): Promise<void> {
  await context.route(noticesUrl, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status, json: { code: 'SERVICE_UNAVAILABLE' } })
      : route.fallback()
  )
}

test('the demo student cannot send a late notice outside the class hours', async ({
  context,
  page
}) => {
  const server = await mockStudentSession(context, undefined, { demoStudent: true })
  await pauseClassMorning(page)
  await page.goto('/')
  await signIn(page, 'Entrar')

  await page.getByRole('link', { name: 'Avisar' }).click()
  await page.locator('#hora-llegada').fill('09:00')
  await sendButton(page).click()
  await expect(page.getByRole('alert')).toContainText('La clase empieza a las 09:00')

  await page.locator('#hora-llegada').fill('18:00')
  await sendButton(page).click()
  await expect(page.getByRole('alert')).toContainText('A esa hora la clase ya terminó')

  await expect(page).toHaveURL(noticeFormUrl)
  expect(server.sent).toHaveLength(0)
})

test.describe('student notices on the server', () => {
  let server: NoticeServer

  test.beforeEach(async ({ context, page }) => {
    server = await mockStudentSession(context)
    await pauseClassMorning(page)
    await page.goto('/')
    await signIn(page, 'Entrar')
    await expect(page.getByRole('link', { name: 'Avisar' })).toBeVisible()
  })

  test('sends a late notice and an absence, and shows them after reloading and in another browser', async ({
    browser,
    page
  }) => {
    await submitNotice(page, 'late')
    await expect(page).toHaveURL(dashboardUrl)
    await expect(page.getByRole('status')).toContainText('Gracias por avisar')
    await submitNotice(page, 'absence')
    await expect(page).toHaveURL(dashboardUrl)
    await expect(page.getByRole('status')).toContainText('Gracias por avisar')

    expect(
      server.notices.map(({ kind, date, arrivalTime, reason }) => ({
        kind,
        date,
        arrivalTime,
        reason
      }))
    ).toEqual([
      { kind: 'late', date: '2026-11-11', arrivalTime: '09:30', reason: noticeReason },
      { kind: 'absence', date: '2026-11-11', arrivalTime: null, reason: noticeReason }
    ])

    await page.reload()
    await page.getByRole('link', { name: 'Resumen' }).click()
    await expect(page.getByRole('cell', { name: noticeReason })).toHaveCount(2)

    const otherContext = await browser.newContext({
      locale: 'es-ES',
      timezoneId: 'Europe/Madrid'
    })
    try {
      await mockStudentSession(otherContext, server)
      const otherPage = await otherContext.newPage()
      await otherPage.goto('/')
      await signIn(otherPage, 'Entrar')
      await otherPage.getByRole('link', { name: 'Resumen' }).click()
      await expect(otherPage.getByRole('cell', { name: noticeReason })).toHaveCount(2)
    } finally {
      await otherContext.close()
    }
  })

  test('keeps the form and does not confirm when sending fails', async ({ context, page }) => {
    await failingPosts(context, 503)
    await submitNotice(page, 'absence')

    await expect(page.getByRole('alert')).toContainText('No se pudo enviar el aviso')
    await expect(page).toHaveURL(noticeFormUrl)
    await expect(page.getByRole('textbox', { name: /Quieres contar por qué/ })).toHaveValue(
      noticeReason
    )
    await expect(page.getByRole('button', { name: 'No puedo ir' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(page.getByText('Gracias por avisar')).toHaveCount(0)
    expect(server.notices).toEqual([])
  })

  test('sends the same notice again after a lost response without a duplicate', async ({
    page
  }) => {
    server.loseNextResponse = true
    await submitNotice(page, 'late')
    await expect(page.getByRole('alert')).toContainText('No se pudo enviar el aviso')

    await sendButton(page).click()
    await expect(page).toHaveURL(dashboardUrl)
    await expect(page.getByRole('status')).toContainText('Gracias por avisar')
    expect(server.sent).toHaveLength(2)
    expect(server.sent[1].id).toBe(server.sent[0].id)
    expect(server.notices).toHaveLength(1)
  })

  test('a changed notice after a failure gets a new identifier', async ({ page }) => {
    server.loseNextResponse = true
    await submitNotice(page, 'absence')
    await expect(page.getByRole('alert')).toContainText('No se pudo enviar el aviso')

    await page.getByRole('textbox', { name: /Quieres contar por qué/ }).fill('Otro motivo')
    await sendButton(page).click()
    await expect(page).toHaveURL(dashboardUrl)
    expect(server.sent).toHaveLength(2)
    expect(server.sent[1].id).not.toBe(server.sent[0].id)
    expect(server.notices).toHaveLength(2)
  })

  test('a blank reason is saved as no reason', async ({ page }) => {
    await submitNotice(page, 'absence', '   ')
    await expect(page).toHaveURL(dashboardUrl)
    expect(server.notices).toHaveLength(1)
    expect(server.notices[0].reason).toBeNull()
  })

  test('the send button stays disabled until the server answers', async ({ context, page }) => {
    const reached = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    await context.route(noticesUrl, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      reached.resolve()
      await release.promise
      return route.fallback()
    })
    await submitNotice(page, 'absence')
    await reached.promise
    await expect(sendButton(page)).toBeDisabled()

    release.resolve()
    await expect(page).toHaveURL(dashboardUrl)
    expect(server.notices).toHaveLength(1)
  })

  test('removes the notices saved in the browser without sending them', async ({ page }) => {
    const legacy = [
      {
        email: 'ada.lopez@clase.test',
        kind: 'ausencia',
        date: '2026-11-10',
        arrival: '',
        reason: 'Aviso antiguo de navegador',
        attachmentName: ''
      }
    ]
    await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
      key: storageKeys.notices,
      value: JSON.stringify(legacy)
    })
    await page.reload()
    await expect(page.getByRole('link', { name: 'Avisar' })).toBeVisible()
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), storageKeys.notices))
      .toBeNull()
    expect(server.sent).toHaveLength(0)

    await page.getByRole('link', { name: 'Resumen' }).click()
    await expect(page.getByText('Aviso antiguo de navegador')).toHaveCount(0)
  })

  test('shows the read failure of the notices with a retry', async ({ context, page }) => {
    server.notices.push({
      id: 'aviso-previo',
      kind: 'absence',
      date: '2026-11-10',
      arrivalTime: null,
      reason: 'Aviso previo de prueba',
      createdAt: '2026-11-10T09:00:00.000Z'
    })
    let failing = true
    await context.route(noticesUrl, (route) =>
      route.request().method() === 'GET' && failing
        ? route.fulfill({ status: 500, json: {} })
        : route.fallback()
    )
    await page.getByRole('link', { name: 'Resumen' }).click()
    await expect(page.getByRole('alert')).toContainText('No hemos podido cargar tus avisos.')

    failing = false
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click()
    await expect(page.getByRole('cell', { name: 'Aviso previo de prueba' })).toBeVisible()
  })
})

type FrameAnswer = 'reject' | 'empty' | { rawValue: string }

type QrReader = {
  received: string[]
  liveTracks(): Promise<number>
  frameCount(): Promise<number>
  makeFrameReady(): Promise<void>
  answer(frame: number, answer: FrameAnswer): Promise<void>
}

async function openQrReader(page: Page, frameReady = true): Promise<QrReader> {
  const received = await mockArrival(page)
  const camera = await page.evaluateHandle((ready) => {
    const frames: Array<(answer: FrameAnswer) => void> = []
    const tracks: MediaStreamTrack[] = []
    const video = { ready }
    // El lienzo proporciona pistas reales. La prueba decide cuándo hay imagen y qué lee el detector.
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const stream = document.createElement('canvas').captureStream(0)
        stream.addTrack(stream.getVideoTracks()[0].clone())
        tracks.push(...stream.getTracks())
        return stream
      }
    })
    Object.defineProperty(HTMLVideoElement.prototype, 'play', { value: async () => {} })
    Object.defineProperty(HTMLVideoElement.prototype, 'readyState', {
      get: () => (video.ready ? HTMLMediaElement.HAVE_CURRENT_DATA : HTMLMediaElement.HAVE_NOTHING)
    })
    Object.defineProperty(window, 'BarcodeDetector', {
      value: class {
        detect(): Promise<Array<{ rawValue: string }>> {
          return new Promise((resolve, reject) => {
            frames.push((answer) => {
              if (answer === 'reject') reject(new Error('Detector failed'))
              else resolve(answer === 'empty' ? [] : [answer])
            })
          })
        }
      }
    })
    return { frames, video, tracks }
  }, frameReady)

  await page.getByRole('link', { name: /Registrar asistencia|Record attendance/ }).click()
  const liveTracks = (): Promise<number> =>
    camera.evaluate(({ tracks }) => tracks.filter((track) => track.readyState === 'live').length)
  const frameCount = (): Promise<number> => camera.evaluate(({ frames }) => frames.length)
  await expect.poll(liveTracks).toBe(2)
  return {
    received,
    liveTracks,
    frameCount,
    makeFrameReady: () =>
      camera.evaluate(({ video }) => {
        video.ready = true
      }),
    async answer(frame: number, answer: FrameAnswer) {
      await expect.poll(frameCount).toBeGreaterThanOrEqual(frame)
      await camera.evaluate(({ frames }, input) => frames[input.frame - 1](input.answer), {
        frame,
        answer
      })
    }
  }
}

async function letCameraAdvance(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  )
}

const validClassQr = {
  rawValue: 'https://atempo.test/student/check-in?code=ATEMPO-CLASE-1109-123456'
}

test.describe('student QR reader', () => {
  test.beforeEach(async ({ context, page }) => {
    await mockStudentSession(context)
    await page.clock.setFixedTime(classMorning)
    await page.goto('/')
    await signIn(page, 'Entrar')
  })

  test('recovers from a rejected frame and checks in once', async ({ page }) => {
    const reader = await openQrReader(page)
    await reader.answer(1, 'reject')
    await reader.answer(2, validClassQr)
    await expect(page).toHaveURL(/\/student\/registered$/)
    expect(reader.received).toEqual(['123456'])
    expect(await reader.liveTracks()).toBe(0)
  })

  for (const language of ['es', 'en'] as const) {
    test(`offers manual check-in after three consecutive rejections in ${language}`, async ({
      page
    }) => {
      if (language === 'en') {
        await page.getByLabel('Cuenta').click()
        await page.getByRole('button', { name: 'English' }).click()
        await page.getByLabel('Account', { exact: true }).click()
      }
      const reader = await openQrReader(page)
      await reader.answer(1, 'reject')
      await reader.answer(2, 'reject')
      await expect.poll(reader.frameCount).toBe(3)
      await expect(page.getByRole('alert')).toHaveCount(0)
      expect(await reader.liveTracks()).toBe(2)
      await reader.answer(3, 'reject')
      const problem = language === 'es' ? /lector.*QR.*fallado/i : /QR reader.*stopped/i
      await expect(page.getByRole('alert')).toContainText(problem)
      await letCameraAdvance(page)
      expect(await reader.frameCount()).toBe(3)
      expect(await reader.liveTracks()).toBe(0)
      expect(reader.received).toEqual([])
      await page
        .getByLabel(/Elige tu clase|Choose your class/)
        .selectOption(openStudentClass.session_id)
      await page.getByRole('textbox', { name: /Código de la clase|Class code/ }).fill('654321')
      await page.getByRole('button', { name: /^(Registrar|Record)$/ }).click()
      await expect(page).toHaveURL(/\/student\/registered(?:\?|$)/)
      expect(reader.received).toEqual(['654321'])
    })
  }

  test('waits for a ready frame and clears the rejection count on empty reads', async ({
    page
  }) => {
    const reader = await openQrReader(page, false)
    await letCameraAdvance(page)
    expect(await reader.frameCount()).toBe(0)
    await reader.makeFrameReady()
    await reader.answer(1, 'empty')
    await reader.answer(2, 'reject')
    await reader.answer(3, 'reject')
    await reader.answer(4, 'empty')
    await reader.answer(5, 'reject')
    await reader.answer(6, 'reject')
    await expect.poll(reader.frameCount).toBe(7)
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(reader.received).toEqual([])
    await reader.answer(7, validClassQr)
    await expect(page).toHaveURL(/\/student\/registered$/)
    expect(reader.received).toEqual(['123456'])
    expect(await reader.liveTracks()).toBe(0)
  })

  for (const exit of ['manual entry', 'dashboard'] as const) {
    for (const lateResult of ['QR', 'rejection'] as const) {
      test(`discards a late ${lateResult} after reopening from ${exit}`, async ({ page }) => {
        const reader = await openQrReader(page)
        await reader.answer(1, 'reject')
        await reader.answer(2, 'reject')
        await expect.poll(reader.frameCount).toBe(3)
        if (exit === 'manual entry') {
          await page.getByRole('button', { name: 'Escribir el código' }).click()
        } else {
          await page.getByRole('link', { name: 'Cerrar' }).click()
        }
        await expect.poll(reader.liveTracks).toBe(0)
        if (exit === 'manual entry') {
          await page.getByRole('button', { name: 'Escanear el QR' }).click()
        } else {
          await page.getByRole('link', { name: 'Registrar asistencia' }).click()
        }
        await expect.poll(reader.frameCount).toBe(4)
        await reader.answer(3, lateResult === 'QR' ? { rawValue: '999999' } : 'reject')
        await letCameraAdvance(page)
        expect(await reader.frameCount()).toBe(4)
        expect(await reader.liveTracks()).toBe(2)
        expect(reader.received).toEqual([])
        await reader.answer(4, 'reject')
        await reader.answer(5, 'reject')
        await expect.poll(reader.frameCount).toBe(6)
        await expect(page.getByRole('alert')).toHaveCount(0)
        await reader.answer(6, validClassQr)
        await expect(page).toHaveURL(/\/student\/registered$/)
        expect(reader.received).toEqual(['123456'])
        expect(await reader.liveTracks()).toBe(0)
      })
    }
  }
})
