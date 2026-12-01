import { expect, test, type Page } from '@playwright/test'
import { codeForPeriod } from '../../web/src/student/classCode'
import { todayClass } from '../../web/src/student/studentExample'
import { classMorning, mockStudentSession, signIn } from './studentSession'

// Las pantallas del alumno en el móvil, en los dos temas.
// Son la referencia: un cambio de estilos o de componentes no puede mover ninguna.
const themes = ['atempo-oscuro', 'atempo-claro'] as const

// El código que enseña el QR de clase a la hora fija de la prueba.
function classCodeNow(): string {
  const period = Math.floor(classMorning.getTime() / 30_000)
  return `${todayClass.id}-${codeForPeriod(todayClass.id, period)}`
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

    test('scan, with the camera and with the code', async ({ page }) => {
      await signIn(page, 'Entrar')
      await page.getByRole('link', { name: 'Registrar asistencia' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await capture(page, `web-student-escanear-${theme}-390.png`)

      await page.goto('/student/scan?escribir=true')
      await expect(page.getByRole('heading', { level: 1, name: 'Escribe el código' })).toBeVisible()
      await capture(page, `web-student-escanear-codigo-${theme}-390.png`)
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
      await page.goto(`/student/check-in?code=${classCodeNow()}`)
      await expect(page.getByRole('heading', { level: 1, name: 'Disfruta la clase' })).toBeVisible()
      await capture(page, `web-student-registrado-${theme}-390.png`)
    })
  })
}
