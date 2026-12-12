import { expect, test, type Page } from '@playwright/test'
import { storageKeys } from '../../web/src/storageKeys'
import type { StudentNotice } from '../../web/src/student/notice/studentNotices'
import { exampleStudent, type StudentAccount } from '../../web/src/student/studentExample'
import { classMorning, mockStudentSession, signIn } from './studentSession'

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
  await page.context().route(/\/api\/check-ins$/, async (route) => {
    received.push(route.request().postDataJSON().code)
    await route.fulfill({
      status: 201,
      json: { status: 'present', checkedInAt: classMorning.toISOString() }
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
      await pauseClassMorning(page)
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

const storedStudent: StudentAccount = {
  name: exampleStudent.name,
  email: exampleStudent.email,
  history: [{ date: '2026-11-10', arrival: '08:42', status: 'tarde' }]
}

const otherStudent: StudentAccount = {
  name: 'Bea Prueba',
  email: 'bea.prueba@clase.test',
  history: [{ date: '2026-11-09', arrival: '18:47', status: 'presente' }]
}

const storedAccounts = JSON.stringify([storedStudent, otherStudent])
const legacyAccounts = JSON.stringify([
  {
    ...storedStudent,
    history: [{ label: 'Mar 10 nov', arrival: '08:42', status: 'tarde' }]
  },
  otherStudent
])

async function seedHistory(
  page: Page,
  accounts: string,
  failure?: 'read' | 'read-all' | 'write',
  otherValues: Record<string, string> = {}
): Promise<void> {
  await page.addInitScript(
    ({ key, accounts, failure, otherValues }) => {
      localStorage.setItem(key, accounts)
      for (const [otherKey, value] of Object.entries(otherValues)) {
        localStorage.setItem(otherKey, value)
      }
      if (failure === 'read' || failure === 'read-all') {
        const getItem = Storage.prototype.getItem
        Storage.prototype.getItem = function (this: Storage, itemKey: string): string | null {
          if (this === localStorage && (failure === 'read-all' || itemKey === key)) {
            throw new DOMException('Fallo de lectura')
          }
          return getItem.call(this, itemKey)
        }
        document.addEventListener(
          'restore-student-storage',
          () => {
            Storage.prototype.getItem = getItem
          },
          { once: true }
        )
      }
      if (failure === 'write') {
        const setItem = Storage.prototype.setItem
        Storage.prototype.setItem = function (this: Storage, itemKey: string, value: string): void {
          if (this === localStorage && itemKey === key) throw new DOMException('Fallo de escritura')
          setItem.call(this, itemKey, value)
        }
      }
    },
    { key: storageKeys.accounts, accounts, failure, otherValues }
  )
}

async function signInAndOpenHistory(page: Page): Promise<void> {
  await mockStudentSession(page.context())
  await page.goto('/')
  await signIn(page, 'Entrar')
  await page.getByRole('link', { name: 'Resumen' }).click()
  await expect(page.getByRole('heading', { name: 'Tu asistencia' })).toBeVisible()
}

async function retryHistoryRead(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.dispatchEvent(new Event('restore-student-storage'))
  })
  await page.getByRole('button', { name: 'Reintentar' }).click()
}

async function submitManualCheckIn(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Escribir el código' }).click()
  await page.getByRole('textbox', { name: 'Código de la clase' }).fill('123456')
  await page.getByRole('button', { name: 'Registrar', exact: true }).click()
}

test.describe('student history storage', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(classMorning)
  })

  test('keeps the loaded history and stored value when migration cannot write', async ({
    page
  }) => {
    await seedHistory(page, legacyAccounts, 'write')
    await signInAndOpenHistory(page)

    await expect(page.getByRole('alert')).toContainText(/no se pudo guardar.*historial/i)
    await expect(page.getByRole('row').filter({ hasText: '08:42' })).toContainText(/tarde/i)
    await expect(page.getByRole('region', { name: 'Totales' })).toBeVisible()
    await expect(page.getByRole('cell', { name: '18:47', exact: true })).toHaveCount(0)
    expect(await page.evaluate((key) => localStorage[key], storageKeys.accounts)).toBe(
      legacyAccounts
    )
  })

  test('saves the migrated dates and retains the other account', async ({ page }) => {
    await seedHistory(page, legacyAccounts)
    await signInAndOpenHistory(page)

    await expect(page.getByRole('cell', { name: '08:42', exact: true })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(await page.evaluate((key) => localStorage[key], storageKeys.accounts)).toBe(
      storedAccounts
    )
  })

  test('opens a valid history without requiring a storage write', async ({ page }) => {
    await seedHistory(page, storedAccounts, 'write')
    await signInAndOpenHistory(page)

    await expect(page.getByRole('cell', { name: '08:42', exact: true })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

  test('keeps the normal demo history when the account key is absent', async ({ page }) => {
    await signInAndOpenHistory(page)

    await expect(page.getByRole('cell', { name: '08:57', exact: true })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(await page.evaluate((key) => localStorage.getItem(key), storageKeys.accounts)).toBeNull()
  })

  test('recovers the signed-in student’s own history from the home page after a read failure', async ({
    page
  }) => {
    await page.route(/\/api\/auth\/me$/, async (route) => {
      await route.fulfill({ json: { email: otherStudent.email, profile: 'student' } })
    })
    await seedHistory(page, storedAccounts, 'read')
    await page.goto('/')

    await expect(page.getByRole('alert')).toContainText(/no hemos podido cargar.*asistencia/i)
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(page.getByText(/aún no tienes clases/i)).toHaveCount(0)
    await expect(page).toHaveURL(/\/student\/history$/)
    expect(await page.evaluate((key) => localStorage[key], storageKeys.accounts)).toBe(
      storedAccounts
    )

    await retryHistoryRead(page)

    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByRole('cell', { name: '18:47', exact: true })).toBeVisible()
    await expect(page.getByRole('cell', { name: '08:42', exact: true })).toHaveCount(0)
    await expect(page.getByRole('cell', { name: '08:57', exact: true })).toHaveCount(0)
  })

  for (const path of ['/', '/student/history']) {
    test(`recovers from ${path} when all local storage reads fail`, async ({ page }) => {
      await page.route(/\/api\/auth\/me$/, async (route) => {
        await route.fulfill({ json: { email: storedStudent.email, profile: 'student' } })
      })
      const savedTheme = 'atempo-claro'
      const savedQr = JSON.stringify({
        code: 'ATEMPO-CLASE-1109-123456',
        scannedAt: classMorning.getTime()
      })
      await seedHistory(page, storedAccounts, 'read-all', {
        [storageKeys.theme]: savedTheme,
        [storageKeys.pendingCheckIn]: savedQr
      })
      await page.goto(path)
      if (path === '/') {
        await expect(page).toHaveURL(/\/student\/dashboard$/)
        await page.getByRole('link', { name: 'Resumen' }).click()
      }

      await expect(page.getByRole('alert')).toContainText(/no hemos podido cargar.*asistencia/i)
      await expect(page.getByRole('table')).toHaveCount(0)
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'atempo-oscuro')
      expect(
        await page.evaluate(
          (keys) => ({
            accounts: localStorage[keys.accounts],
            theme: localStorage[keys.theme],
            pendingCheckIn: localStorage[keys.pendingCheckIn]
          }),
          storageKeys
        )
      ).toEqual({
        accounts: storedAccounts,
        theme: savedTheme,
        pendingCheckIn: savedQr
      })

      await retryHistoryRead(page)
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.getByRole('cell', { name: '08:42', exact: true })).toBeVisible()
      await expect(page.getByRole('cell', { name: '18:47', exact: true })).toHaveCount(0)
    })
  }

  const historiesBeforeCheckIn = {
    'with no arrival for the day': storedStudent.history,
    'with an outdated arrival for the day': [
      { date: '2026-11-11', arrival: '09:16', status: 'tarde' },
      ...storedStudent.history
    ]
  }

  for (const [scenario, history] of Object.entries(historiesBeforeCheckIn)) {
    test(`keeps a confirmed check-in until the saved history can be read ${scenario}`, async ({
      page
    }) => {
      await mockStudentSession(page.context())
      await mockArrival(page)
      const previous = JSON.stringify([{ ...storedStudent, history }, otherStudent])
      await seedHistory(page, previous, 'read')
      await page.goto('/')
      await signIn(page, 'Entrar')
      const register = page.getByRole('link', { name: 'Registrar asistencia' })
      await expect(register).toBeVisible()

      await page.goto('/student/check-in?code=ATEMPO-CLASE-1109-123456')
      await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
      await expect(page.getByText(/has entrado a las 0?8:40/i)).toBeVisible()
      expect(await page.evaluate((key) => localStorage[key], storageKeys.accounts)).toBe(previous)

      await page.getByRole('link', { name: 'Volver al inicio' }).click()
      await expect(page.getByText(/en clase desde las 0?8:40/i)).toBeVisible()
      await expect(register).toHaveCount(0)
      await page.getByRole('link', { name: 'Resumen' }).click()
      await expect(page.getByRole('alert')).toContainText(/no hemos podido cargar.*asistencia/i)
      await retryHistoryRead(page)

      await expect(page.getByRole('alert')).toHaveCount(0)
      const confirmedArrival = page.getByRole('cell', { name: '08:40', exact: true })
      await expect(confirmedArrival).toHaveCount(1)
      await expect(page.getByRole('row').filter({ has: confirmedArrival })).toContainText(
        /presente/i
      )
      await expect(page.getByRole('cell', { name: '09:16', exact: true })).toHaveCount(0)
      await expect(page.getByRole('cell', { name: '08:42', exact: true })).toBeVisible()
      await expect(page.getByRole('cell', { name: '18:47', exact: true })).toHaveCount(0)
      const saved = await page.evaluate(
        (key) => JSON.parse(localStorage[key]),
        storageKeys.accounts
      )
      expect(saved).toEqual([
        {
          ...storedStudent,
          history: [
            { date: '2026-11-11', arrival: '08:40', status: 'presente' },
            ...storedStudent.history
          ]
        },
        otherStudent
      ])
    })
  }

  test('keeps the corrected check-in when another confirmation arrives before recovery', async ({
    page
  }) => {
    await mockStudentSession(page.context())
    const correctedAt = new Date('2026-11-11T09:16:00+01:00')
    let corrected = false
    await page.context().route(/\/api\/check-ins$/, async (route) => {
      await route.fulfill({
        status: corrected ? 200 : 201,
        json: corrected
          ? { status: 'late', checkedInAt: correctedAt.toISOString() }
          : { status: 'present', checkedInAt: classMorning.toISOString() }
      })
    })
    const previous = JSON.stringify([
      {
        ...storedStudent,
        history: [
          { date: '2026-11-11', arrival: '08:45', status: 'presente' },
          ...storedStudent.history
        ]
      },
      otherStudent
    ])
    await seedHistory(page, previous, 'read')
    await page.goto('/')
    await useCamera(page, 'waiting')
    await signIn(page, 'Entrar')
    await page.getByRole('link', { name: 'Registrar asistencia' }).click()

    await submitManualCheckIn(page)
    await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
    await expect(page.getByText(/has entrado a las 0?8:40/i)).toBeVisible()
    expect(await page.evaluate((key) => localStorage[key], storageKeys.accounts)).toBe(previous)

    corrected = true
    await page.clock.setFixedTime(new Date('2026-11-11T09:20:00+01:00'))
    await page.goBack()
    await submitManualCheckIn(page)
    await expect(page.getByRole('heading', { name: 'Disfruta la clase' })).toBeVisible()
    await expect(page.getByText(/has entrado a las 0?9:16/i)).toBeVisible()
    expect(await page.evaluate((key) => localStorage[key], storageKeys.accounts)).toBe(previous)

    await page.goBack()
    await submitManualCheckIn(page)
    await expect(page.getByRole('alert')).toContainText(/ya estás dentro desde las 0?9:16/i)
    expect(await page.evaluate((key) => localStorage[key], storageKeys.accounts)).toBe(previous)

    await page.getByRole('link', { name: 'Cerrar', exact: true }).click()
    await page.getByRole('link', { name: 'Resumen' }).click()
    await expect(page.getByRole('alert')).toContainText(/no hemos podido cargar.*asistencia/i)
    await retryHistoryRead(page)

    await expect(page.getByRole('alert')).toHaveCount(0)
    const correctedArrival = page.getByRole('cell', { name: '09:16', exact: true })
    await expect(correctedArrival).toHaveCount(1)
    await expect(page.getByRole('row').filter({ has: correctedArrival })).toContainText(/tarde/i)
    await expect(page.getByRole('cell', { name: '08:40', exact: true })).toHaveCount(0)
    await expect(page.getByRole('cell', { name: '08:42', exact: true })).toBeVisible()
    const saved = await page.evaluate((key) => JSON.parse(localStorage[key]), storageKeys.accounts)
    expect(saved).toEqual([
      {
        ...storedStudent,
        history: [
          { date: '2026-11-11', arrival: '09:16', status: 'tarde' },
          ...storedStudent.history
        ]
      },
      otherStudent
    ])
  })

  for (const timing of ['before', 'after'] as const) {
    test(`keeps the newest server check-in when an older response arrives ${timing} recovery`, async ({
      page
    }) => {
      await mockStudentSession(page.context())
      await page.clock.setFixedTime(new Date('2026-11-11T09:20:00+01:00'))
      await seedHistory(page, storedAccounts, 'read')
      await page.addInitScript(() => {
        const readJson = Response.prototype.json
        Response.prototype.json = async function (this: Response): Promise<unknown> {
          const result: unknown = await readJson.call(this)
          if (this.status === 201 && this.url.endsWith('/api/check-ins')) {
            // El aviso llega después de que la aplicación procese el cuerpo de la respuesta.
            setTimeout(() => {
              document.documentElement.dataset.olderCheckInRead = 'true'
            }, 0)
          }
          return result
        }
      })
      const olderResponse = Promise.withResolvers<void>()
      const checkInUrl = /\/api\/check-ins$/
      let requests = 0
      await page.context().route(checkInUrl, async (route) => {
        requests += 1
        if (requests === 1) {
          await olderResponse.promise
          await route.fulfill({
            status: 201,
            json: {
              status: 'late',
              checkedInAt: '2026-11-11T08:16:00.000Z',
              updatedAt: '2026-11-11T08:16:00.000Z'
            }
          })
          return
        }
        await route.fulfill({
          status: 200,
          json: {
            status: 'present',
            checkedInAt: '2026-11-11T08:00:00.000Z',
            updatedAt: '2026-11-11T08:19:00.000Z'
          }
        })
      })

      async function sendOlderResponse(): Promise<void> {
        olderResponse.resolve()
        await expect(page.locator('html')).toHaveAttribute('data-older-check-in-read', 'true')
      }

      try {
        await page.goto('/')
        await useCamera(page, 'waiting')
        await signIn(page, 'Entrar')
        const register = page.getByRole('link', { name: 'Registrar asistencia' })
        await register.click()
        const firstPost = page.waitForRequest(checkInUrl)
        await submitManualCheckIn(page)
        await firstPost
        await page.getByRole('link', { name: 'Cerrar', exact: true }).click()
        await register.click()
        await submitManualCheckIn(page)
        await expect(page.getByText(/has entrado a las 0?9:00/i)).toBeVisible()
        expect(await page.evaluate((key) => localStorage[key], storageKeys.accounts)).toBe(
          storedAccounts
        )

        if (timing === 'before') {
          await sendOlderResponse()
          await expect(page.getByText(/has entrado a las 0?9:00/i)).toBeVisible()
          expect(await page.evaluate((key) => localStorage[key], storageKeys.accounts)).toBe(
            storedAccounts
          )
        }

        await page.getByRole('link', { name: 'Volver al inicio' }).click()
        await page.getByRole('link', { name: 'Resumen' }).click()
        await expect(page.getByRole('alert')).toContainText(/no hemos podido cargar.*asistencia/i)
        await retryHistoryRead(page)

        if (timing === 'after') await sendOlderResponse()
        const confirmedArrival = page.getByRole('cell', { name: '09:00', exact: true })
        await expect(confirmedArrival).toHaveCount(1)
        await expect(page.getByRole('row').filter({ has: confirmedArrival })).toContainText(
          /presente/i
        )
        await expect(page.getByRole('cell', { name: '09:16', exact: true })).toHaveCount(0)
        await expect(page.getByRole('cell', { name: '08:42', exact: true })).toBeVisible()
        expect(
          await page.evaluate((key) => JSON.parse(localStorage[key]), storageKeys.accounts)
        ).toEqual([
          {
            ...storedStudent,
            history: [
              { date: '2026-11-11', arrival: '09:00', status: 'presente' },
              ...storedStudent.history
            ]
          },
          otherStudent
        ])
      } finally {
        olderResponse.resolve()
      }
    })
  }

  test('requires a student session even if loading the local accounts fails', async ({ page }) => {
    await mockStudentSession(page.context())
    await seedHistory(page, storedAccounts, 'read')
    await page.goto('/student/history')

    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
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
      await page.getByRole('textbox', { name: /Código de la clase|Class code/ }).fill('654321')
      await page.getByRole('button', { name: /^(Registrar|Record)$/ }).click()
      await expect(page).toHaveURL(/\/student\/registered$/)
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
