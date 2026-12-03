import { expect, test, type Page } from '@playwright/test'
import { classMorning, mockStudentSession, signIn } from './studentSession'

// Las pantallas del alumno en el móvil, en los dos temas.
// Son la referencia: un cambio de estilos o de componentes no puede mover ninguna.
const themes = ['atempo-oscuro', 'atempo-claro'] as const

// POST /check-ins del router responde que Ada ha llegado a su hora.
async function mockArrival(page: Page): Promise<void> {
  await page.context().route(/\/api\/check-ins$/, async (route) => {
    await route.fulfill({
      status: 201,
      json: { status: 'present', checkedInAt: classMorning.toISOString() }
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
      await capture(page, `web-student-historial-${theme}-390.png`)

      await page.locator('#history-filter-status').selectOption('tarde')
      await capture(page, `web-student-historial-filtro-tarde-${theme}-390.png`)

      await page.locator('#history-filter-status').selectOption('ausente')
      await page.locator('#history-filter-from').click()
      await page
        .getByRole('dialog', { name: 'Elegir día' })
        .getByRole('button', { name: /\b11\b/ })
        .first()
        .click()
      await expect(page.getByText('No hay clases que coincidan con los filtros.')).toBeVisible()
      await capture(page, `web-student-historial-sin-resultados-${theme}-390.png`)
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
