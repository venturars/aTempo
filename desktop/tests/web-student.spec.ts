import { expect, test, type Locator, type Page } from '@playwright/test'
import type { StudentAttendance } from '../../web/src/student/history/studentAttendancesApi'
import { classMorning, mockStudentSession, signIn } from './studentSession'

// Las pantallas del alumno en el móvil, en los dos temas.
// Son la referencia: un cambio de estilos o de componentes no puede mover ninguna.
const themes = ['atempo-oscuro', 'atempo-claro'] as const

// POST /check-ins del router responde que Ada ha llegado a su hora.
async function mockArrival(page: Page): Promise<void> {
  await page.context().route(/\/api\/check-ins$/, async (route) => {
    await route.fulfill({
      status: 201,
      json: { status: 'present', checkedInAt: '2026-11-11T08:40:00+01:00' }
    })
  })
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
      await page.goto('/')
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
    await target.route(studentHistoryUrl, (route) => route.fulfill({ json: history }))
  }
  await readHistory(context)
  await context.route(/\/api\/check-ins$/, (route) => {
    const alreadySaved = history.some(({ sessionId }) => sessionId === adaMark.sessionId)
    if (!alreadySaved) history = [secondClass, adaMark, priorAbsence]
    return route.fulfill({ status: alreadySaved ? 200 : 201, json: adaMark })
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
    await route.fulfill({ status, json: rows })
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
  let email: string | null = null
  let holdAdaRead = false
  let expiredAccess = false
  let refreshAttempts = 0
  const oldRead = Promise.withResolvers<void>()
  const releaseOldRead = Promise.withResolvers<void>()
  const oldReadFinished = Promise.withResolvers<void>()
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
      : route.fulfill({ json: { email, profile: 'student', person: null } })
  })
  await context.route(studentHistoryUrl, async (route) => {
    if (email === null || expiredAccess) return route.fulfill({ status: 401, json: {} })
    if (email === ada && holdAdaRead) {
      oldRead.resolve()
      await releaseOldRead.promise
      try {
        await route.fulfill({ json: [adaMark] })
      } finally {
        oldReadFinished.resolve()
      }
      return
    }
    return route.fulfill({ json: email === ada ? [adaMark] : [priorAbsence] })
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
