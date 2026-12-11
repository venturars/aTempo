import { expect, test, type Locator, type Page } from '@playwright/test'
import { storageKeys } from '../../web/src/storageKeys'
import type { StudentAttendance } from '../../web/src/student/history/studentAttendancesApi'
import type { StudentNotice } from '../../web/src/student/notice/studentNotices'
import { classMorning, mockStudentSession, signIn } from './studentSession'

// Las pantallas del alumno en el móvil, en los dos temas.
// Son la referencia: un cambio de estilos o de componentes no puede mover ninguna.
const themes = ['atempo-oscuro', 'atempo-claro'] as const

async function pauseClassMorning(page: Page): Promise<void> {
  await page.clock.install({ time: new Date(classMorning.getTime() - 60_000) })
  await page.clock.pauseAt(classMorning)
}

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
        route.fulfill({ json: checkedIn ? [savedMark] : [] })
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

const previousNotice: StudentNotice = {
  email: 'ada.lopez@clase.test',
  kind: 'ausencia',
  date: '2026-11-09',
  arrival: '',
  reason: 'Aviso anterior de prueba',
  attachmentName: ''
}

const noticeReason = 'Motivo del aviso de prueba'

async function submitNotice(page: Page, kind: StudentNotice['kind']): Promise<void> {
  await page.getByRole('link', { name: 'Avisar' }).click()
  if (kind === 'ausencia') {
    await page.getByRole('button', { name: 'No puedo ir' }).click()
  } else {
    await page.locator('#hora-llegada').fill('09:30')
  }
  await page.getByRole('textbox', { name: /Quieres contar por qué/ }).fill(noticeReason)
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
}

async function seedNotices(
  page: Page,
  previous: string,
  failure?: 'read' | 'write'
): Promise<void> {
  await page.evaluate(
    ({ key, previous, failure }) => {
      localStorage.setItem(key, previous)
      if (failure === 'read') {
        const getItem = Storage.prototype.getItem
        Storage.prototype.getItem = function (this: Storage, itemKey: string): string | null {
          if (this === localStorage && itemKey === key) throw new DOMException('Fallo de lectura')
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
    { key: storageKeys.notices, previous, failure }
  )
}

async function expectNoticeSaveFailure(
  page: Page,
  kind: StudentNotice['kind'],
  previous: string
): Promise<void> {
  await expect(page.getByRole('alert')).toContainText(/no se pudo guardar el aviso/i)
  await expect(page).toHaveURL(/\/student\/notice$/)
  await expect(page.getByRole('textbox', { name: /Quieres contar por qué/ })).toHaveValue(
    noticeReason
  )
  if (kind === 'ausencia') {
    await expect(page.getByRole('button', { name: 'No puedo ir' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  } else {
    await expect(page.locator('#hora-llegada')).toHaveValue('09:30')
  }
  await expect(page.getByText(/Gracias por avisar/)).toBeHidden()
  const saved = await page.evaluate((key) => localStorage[key], storageKeys.notices)
  expect(saved).toBe(previous)
}

test.describe('student notice storage', () => {
  test.beforeEach(async ({ context, page }) => {
    await mockStudentSession(context)
    await pauseClassMorning(page)
    await page.goto('/')
    await signIn(page, 'Entrar')
    await expect(page.getByRole('link', { name: 'Avisar' })).toBeVisible()
  })

  test('keeps the absence form and saved notices when reading fails', async ({ page }) => {
    const previous = JSON.stringify([previousNotice])
    await seedNotices(page, previous, 'read')
    await submitNotice(page, 'ausencia')
    await expectNoticeSaveFailure(page, 'ausencia', previous)
  })

  test('keeps the late notice form and malformed saved data', async ({ page }) => {
    const previous = '[{"kind":"ausencia"'
    await seedNotices(page, previous)
    await submitNotice(page, 'retraso')
    await expectNoticeSaveFailure(page, 'retraso', previous)
  })

  test('shows readable notices in order and preserves a partly unreadable list', async ({
    page
  }) => {
    const recent = { ...previousNotice, date: '2026-11-10', reason: 'Aviso reciente de prueba' }
    const previous = JSON.stringify([previousNotice, { kind: 'ilegible' }, recent])
    await seedNotices(page, previous)
    await page.getByRole('link', { name: 'Resumen' }).click()
    const reasons = page.getByRole('cell', { name: /Aviso (anterior|reciente) de prueba/ })
    await expect(reasons).toHaveText([recent.reason, previousNotice.reason])
    await submitNotice(page, 'ausencia')
    await expectNoticeSaveFailure(page, 'ausencia', previous)
  })

  const unreadableNotices: Record<
    string,
    Omit<StudentNotice, 'date'> & {
      date?: string
      day?: string
    }
  > = {
    'an impossible date': {
      ...previousNotice,
      date: '2026-02-31',
      reason: 'Aviso con fecha imposible'
    },
    'an impossible late arrival time': {
      ...previousNotice,
      kind: 'retraso',
      arrival: '25:15',
      reason: 'Aviso con hora imposible'
    },
    'an absence with an impossible time': {
      ...previousNotice,
      arrival: '25:15',
      reason: 'Ausencia con hora imposible'
    },
    'an absence with a valid arrival time': {
      ...previousNotice,
      arrival: '09:30',
      reason: 'Ausencia con hora de llegada'
    },
    'a legacy date followed by another day': {
      ...previousNotice,
      date: undefined,
      day: 'Lun 9 nov - Mar 10 nov',
      reason: 'Aviso con varios días en la etiqueta'
    },
    'a legacy date followed by a year': {
      ...previousNotice,
      date: undefined,
      day: 'Lun 9 nov 2025',
      reason: 'Aviso con año en la etiqueta'
    }
  }

  for (const [scenario, invalid] of Object.entries(unreadableNotices)) {
    test(`shows valid notices without rewriting a list with ${scenario}`, async ({ page }) => {
      const legacy = { ...previousNotice, date: undefined, day: 'Lun 9 nov' }
      const recent: StudentNotice = {
        ...previousNotice,
        date: '2026-11-10',
        kind: 'retraso',
        arrival: '23:59',
        reason: 'Aviso reciente de prueba'
      }
      const previous = JSON.stringify([legacy, invalid, recent])
      await seedNotices(page, previous)
      await page.getByRole('link', { name: 'Resumen' }).click()

      const reasons = page.getByRole('cell', { name: /Aviso (anterior|reciente) de prueba/ })
      await expect(reasons).toHaveCount(2)
      await expect(reasons.nth(0)).toContainText(recent.reason)
      await expect(reasons.nth(1)).toHaveText(previousNotice.reason)
      await expect(page.getByRole('cell').filter({ hasText: invalid.reason })).toHaveCount(0)
      await submitNotice(page, 'ausencia')
      await expectNoticeSaveFailure(page, 'ausencia', previous)
    })
  }

  test('keeps the late notice form and saved notices when writing fails', async ({ page }) => {
    const previous = JSON.stringify([previousNotice])
    await seedNotices(page, previous, 'write')
    await submitNotice(page, 'retraso')
    await expectNoticeSaveFailure(page, 'retraso', previous)
  })

  const successfulCases = [
    { kind: 'ausencia', original: [], arrival: '', name: 'creates the first notice' },
    {
      kind: 'retraso',
      original: [previousNotice],
      arrival: '09:30',
      name: 'appends to existing notices'
    }
  ] as const

  for (const { kind, original, arrival, name } of successfulCases) {
    test(name, async ({ page }) => {
      if (original.length > 0) await seedNotices(page, JSON.stringify(original))
      await submitNotice(page, kind)
      await expect(page).toHaveURL(/\/student\/dashboard$/)
      await expect(page.getByRole('status')).toContainText(/Gracias por avisar/)
      const saved = await page.evaluate((key) => {
        const value = localStorage.getItem(key)
        return value === null ? null : JSON.parse(value)
      }, storageKeys.notices)
      expect(saved).toEqual([
        ...original,
        {
          email: previousNotice.email,
          date: '2026-11-11',
          kind,
          reason: noticeReason,
          arrival,
          attachmentName: ''
        }
      ])
    })
  }
})
