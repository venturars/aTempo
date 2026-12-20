import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createServer, type InlineConfig, type ViteDevServer } from 'vite'
import electronConfig from '../electron.vite.config'
import { launchHiddenElectron } from './helpers/electron'

const dayNames = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes']
const dayLetters = ['L', 'M', 'X', 'J', 'V']
const sessionMarkLabels = Array.from({ length: 12 }, () => 'Presente').concat('Tarde', 'Ausencia')
const absentFromScreen = [
  'Google',
  'Microsoft',
  'olvid',
  'Mantener la sesión',
  'demo',
  'Privacidad',
  'Términos',
  'Ayuda',
  '¿Ya tienes una cuenta?',
  'Crear mi cuenta'
]
const errorPhrases = [
  'El correo es obligatorio.',
  'La contraseña es obligatoria.',
  'El correo no tiene una forma válida.'
]

type Box = {
  x: number
  y: number
  width: number
  height: number
}

type BodyStyle = {
  fontFamily: string
  backgroundColor: string
}

async function openApp(): Promise<{ app: ElectronApplication; window: Page }> {
  const app = await launchHiddenElectron()
  const window = await app.firstWindow()
  await window.setViewportSize({ width: 960, height: 720 })
  await expect(window.getByRole('heading', { level: 1 })).toBeVisible()
  await window.evaluate(() => document.fonts.ready)
  return { app, window }
}

async function withApp(run: (window: Page) => Promise<void>): Promise<void> {
  const { app, window } = await openApp()
  try {
    await run(window)
  } finally {
    await app.close()
  }
}

function claimPanel(window: Page): Locator {
  return window.locator('section').filter({ has: window.locator('#claim') })
}

async function readBox(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  if (box === null) {
    throw new Error('El elemento no tiene recuadro.')
  }
  return box
}

async function expectPanelLeftOfForm(window: Page): Promise<void> {
  const panelBox = await readBox(claimPanel(window))
  const formBox = await readBox(window.locator('form'))
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(formBox.x)
}

async function expectPanelAboveForm(window: Page): Promise<void> {
  const panelBox = await readBox(claimPanel(window))
  const formBox = await readBox(window.locator('form'))
  expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(formBox.y)
}

async function expectTrimester(window: Page): Promise<void> {
  const days = window.getByRole('listitem', {
    name: /^(lunes|martes|miércoles|jueves|viernes)$/
  })
  await expect(days).toHaveCount(5)

  const names = await days.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('aria-label'))
  )
  expect(names).toEqual(dayNames)

  const letters = await days.evaluateAll((nodes) =>
    nodes.map((node) => (node.textContent ?? '').replace(/\s+/g, ''))
  )
  expect(letters).toEqual(dayLetters)

  for (const name of dayNames) {
    const marks = window.getByRole('listitem', { name }).getByRole('img')
    await expect(marks).toHaveCount(14)
    const labels = await marks.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('aria-label'))
    )
    expect(labels).toEqual(sessionMarkLabels)
  }
}

async function expectLegend(window: Page): Promise<void> {
  const legend = window.getByRole('list').filter({ hasText: 'Presente' })
  await expect(legend.getByRole('listitem')).toHaveText(['Presente', 'Tarde', 'Ausencia'])
}

async function expectLoginFields(window: Page): Promise<void> {
  await expect(window.getByLabel('Correo')).toBeVisible()
  await expect(window.getByLabel('Contraseña')).toBeVisible()
  await expect(window.getByRole('button', { name: 'Entrar' })).toBeVisible()
}

async function expectSingleClaim(window: Page): Promise<void> {
  await expect(window.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(
    window.getByRole('heading', { name: 'Pasar lista ya no es parte de la clase.' })
  ).toBeVisible()
}

async function expectNoAlert(window: Page): Promise<void> {
  await expect(window.getByRole('status')).toHaveCount(0)
}

function invitationNotices(window: Page): Locator {
  return window.getByRole('status').filter({
    hasText:
      /Este enlace de invitación no es válido\.|Esta invitación ya está activada\. Entra con tu contraseña\./
  })
}

async function expectNoErrorPhrases(window: Page): Promise<void> {
  for (const phrase of errorPhrases) {
    await expect(window.getByText(phrase)).toHaveCount(0)
  }
}

async function expectAbsentCopy(window: Page): Promise<void> {
  const text = await window.locator('body').innerText()
  for (const phrase of absentFromScreen) {
    expect(text).not.toContain(phrase)
  }
}

// Fondo y anillo de la casilla, fondo de la tarjeta y el token base-100, resueltos por el navegador.
function fieldColors(field: Locator): Promise<string[]> {
  return field.evaluate((input) => {
    const token = (name: string): string => {
      const probe = document.createElement('span')
      probe.style.backgroundColor = `var(${name})`
      document.body.append(probe)
      const value = getComputedStyle(probe).backgroundColor
      probe.remove()
      return value
    }
    const card = input.closest('section')
    // La contraseña lleva el campo en un contenedor .input con el botón de ojo dentro (#239).
    const box = input.closest('.input') ?? input
    return [
      getComputedStyle(box).backgroundColor,
      getComputedStyle(box).boxShadow,
      card === null ? '' : getComputedStyle(card).backgroundColor,
      token('--color-base-100')
    ]
  })
}

function readBodyStyle(window: Page): Promise<BodyStyle> {
  return window.locator('body').evaluate((body) => {
    const style = getComputedStyle(body)
    return {
      fontFamily: style.fontFamily,
      backgroundColor: style.backgroundColor
    }
  })
}

test('shows the claim panel beside the form', async () => {
  await withApp(async (window) => {
    const hash = await window.evaluate(() => globalThis.location.hash)
    expect(hash).toBe('')
    await expect(window.getByRole('heading', { name: 'Dashboard alumno' })).toHaveCount(0)
    await expect(window.getByRole('heading', { name: 'Esta semana' })).toHaveCount(0)
    await expect(window.locator('html')).toHaveAttribute('data-theme', 'atempo-oscuro')
    await expect(window.getByText('aTempo')).toBeVisible()
    await expect(
      window.getByRole('heading', { level: 2, name: 'Trimestre de ejemplo' })
    ).toBeVisible()
    await expectSingleClaim(window)
    await expectTrimester(window)
    await expectLegend(window)
    await expectLoginFields(window)
    await expect(window.getByText('Entra con tu correo.')).toHaveCount(0)
    const card = window.locator('section').filter({ has: window.locator('form') })
    await expect(card.locator(':scope > :first-child').getByRole('group')).toHaveAccessibleName(
      'Idioma'
    )
    const firstAfterLanguage = await card.evaluate(
      (section) => section.children[1]?.querySelector('label')?.textContent ?? ''
    )
    expect(firstAfterLanguage).toBe('Correo')
    await expectPanelLeftOfForm(window)
    await expectNoAlert(window)
    await expectAbsentCopy(window)
    await expect(window).toHaveScreenshot('login-empty.png', { animations: 'disabled' })
  })
})

test('marks the login fields with the system ring over the base-100 card in both themes', async () => {
  await withApp(async (window) => {
    for (const theme of ['atempo-oscuro', 'atempo-claro']) {
      await window.evaluate(
        (value) => document.documentElement.setAttribute('data-theme', value),
        theme
      )
      for (const label of ['Correo', 'Contraseña']) {
        await expect
          .poll(async () => {
            const [field, ring, card, base100] = await fieldColors(window.getByLabel(label))
            return field === base100 && card === base100 && ring.endsWith('1px inset')
          }, `${theme} ${label}`)
          .toBe(true)
      }
    }
  })
})

test('shows both errors when the fields are empty', async () => {
  await withApp(async (window) => {
    await window.getByRole('button', { name: 'Entrar' }).click()

    await expect(window.getByText('El correo es obligatorio.')).toBeVisible()
    await expect(window.getByText('La contraseña es obligatoria.')).toBeVisible()
    await expect(window.getByLabel('Correo')).toHaveAttribute('aria-invalid', 'true')
    await expect(window.getByLabel('Contraseña')).toHaveAttribute('aria-invalid', 'true')
    await expectNoAlert(window)
    await expect(window).toHaveScreenshot('login-errors.png', {
      animations: 'disabled',
      maxDiffPixels: 1
    })
  })
})

test('distinguishes invitation notices from an independent live region', async ({ page }) => {
  await page.setContent('<div role="status" class="sr-only"></div>')
  await expect(page.getByRole('status')).toHaveCount(1)
  await expect(invitationNotices(page)).toHaveCount(0)

  for (const notice of [
    'Este enlace de invitación no es válido.',
    'Esta invitación ya está activada. Entra con tu contraseña.'
  ]) {
    await page.evaluate((text) => {
      const element = document.createElement('div')
      element.setAttribute('role', 'status')
      element.textContent = text
      document.body.append(element)
    }, notice)
    await expect(invitationNotices(page)).toHaveCount(1)
    await invitationNotices(page).evaluate((element) => element.remove())
    await expect(page.getByRole('status')).toHaveCount(1)
  }
})

test('opens the professor panel from the demo login and keeps attendance navigation working', async () => {
  await withApp(async (window) => {
    await window.getByLabel('Correo').fill('  PROFESOR@ATEMPO.TEST  ')
    await window.getByLabel('Contraseña').fill('Profesor123!')
    await window.getByRole('button', { name: 'Entrar' }).click()

    await expect(window).toHaveURL(/#\/teacher\/panel$/)
    await expect(window.getByRole('navigation', { name: 'Secciones' })).toBeVisible()
    await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
    await expect(window.getByRole('button', { name: 'Abrir lista' })).toBeVisible()
    await expect(window.getByText('secreta')).toHaveCount(0)
    await expect(invitationNotices(window)).toHaveCount(0)
    await expectNoErrorPhrases(window)

    await window.getByRole('button', { name: 'Abrir lista' }).click()
    const molero = window.getByRole('row', { name: /Diego Molero/ })
    await molero.getByText('Pendiente').click()
    await window.getByRole('button', { name: 'Presente' }).click()
    const reason = window.getByRole('dialog', { name: /^Cambiar / })
    await reason.getByLabel('Motivo').fill('Corrección en clase')
    await reason.getByRole('button', { name: 'Guardar', exact: true }).click()
    await expect(molero.getByRole('button', { name: 'Presente', exact: true })).toBeVisible()
    await expect(molero.getByRole('button', { name: '—', exact: true })).toBeVisible()

    await window.getByRole('button', { name: 'Cerrar lista' }).click()
    const dialog = window.getByRole('dialog')
    await expect(dialog).toContainText('Los pendientes pasarán a ausentes.')
    await dialog.getByRole('button', { name: 'Cerrar lista' }).click()
    await expect(window.getByRole('button', { name: 'Volver a abrir' })).toBeVisible()
    await expect(window.getByText('Cerrada')).toHaveCount(0)
    await expect(
      window.getByRole('row', { name: /Diego Torres/ }).getByText('Ausente')
    ).toBeVisible()
    await expect(molero.getByRole('button', { name: 'Presente', exact: true })).toBeVisible()

    await window.getByRole('button', { name: 'Sesiones' }).click()
    await window.getByRole('button', { name: /Mar 10 nov/ }).click()
    await expect(window.getByRole('heading', { level: 1, name: 'Mar 10 nov 2026' })).toBeVisible()
    await window.getByRole('button', { name: 'Diego Torres' }).click()
    await expect(window.getByRole('button', { name: 'Volver a Mar 10 nov 2026' })).toBeVisible()
    await expect(window.getByRole('heading', { level: 1, name: 'Diego Torres' })).toBeVisible()

    await window.locator('aside details.dropdown > summary').click()
    await window.getByRole('button', { name: 'Ajustes', exact: true }).click()
    await window.getByRole('button', { name: 'Claro' }).click()
    await expect(window.locator('html')).toHaveAttribute('data-theme', 'atempo-claro')
    await window.getByRole('button', { name: 'Oscuro' }).click()
    await expect(window.locator('html')).toHaveAttribute('data-theme', 'atempo-oscuro')
  })
})

test('remembers the theme chosen in Ajustes after reloading', async () => {
  await withApp(async (window) => {
    await window.getByLabel('Correo').fill('profesor@atempo.test')
    await window.getByLabel('Contraseña').fill('Profesor123!')
    await window.getByRole('button', { name: 'Entrar' }).click()
    await window.locator('aside details.dropdown > summary').click()
    await window.getByRole('button', { name: 'Ajustes', exact: true }).click()
    await window.getByRole('button', { name: 'Claro' }).click()
    await expect(window.locator('html')).toHaveAttribute('data-theme', 'atempo-claro')

    await window.reload()
    await expect(window.locator('html')).toHaveAttribute('data-theme', 'atempo-claro')
  })
})

test('login shows the theme switch next to the language picker and toggles data-theme', async () => {
  await withApp(async (window) => {
    const toggle = window.getByRole('switch', { name: 'Tema oscuro', exact: true })
    const language = window.getByRole('group', { name: 'Idioma', exact: true })
    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await expect(window.locator('html')).toHaveAttribute('data-theme', 'atempo-oscuro')

    const toggleBox = await readBox(toggle)
    const languageBox = await readBox(language)
    expect(Math.abs(toggleBox.y - languageBox.y)).toBeLessThan(languageBox.height)

    await toggle.click()
    await expect(window.locator('html')).toHaveAttribute('data-theme', 'atempo-claro')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
  })
})

test('login stores the chosen theme in localStorage', async () => {
  await withApp(async (window) => {
    const toggle = window.getByRole('switch', { name: 'Tema oscuro', exact: true })
    const readStoredTheme = (): Promise<string | null> =>
      window.evaluate(() => localStorage.getItem('atempo-theme'))

    await toggle.click()
    await expect.poll(readStoredTheme).toBe('atempo-claro')

    await toggle.click()
    await expect.poll(readStoredTheme).toBe('atempo-oscuro')
  })
})

test('stacks the panel and the form when the window is narrow', async () => {
  await withApp(async (window) => {
    await window.setViewportSize({ width: 390, height: 844 })

    await expectSingleClaim(window)
    await expectTrimester(window)
    await expectLegend(window)
    await expectLoginFields(window)
    await expectPanelAboveForm(window)
    await expect(window.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(window).toHaveScreenshot('login-narrow.png', { animations: 'disabled' })
  })
})

test('changes colors and font with the light theme', async () => {
  await withApp(async (window) => {
    await expect(window.locator('html')).toHaveAttribute('data-theme', 'atempo-oscuro')
    const dark = await readBodyStyle(window)

    await window.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'atempo-claro')
    })
    await window.evaluate(() => document.fonts.ready)

    const light = await readBodyStyle(window)
    expect(light.fontFamily).toContain('Inter')
    expect(light.backgroundColor).not.toBe(dark.backgroundColor)

    await expect(window.locator('html')).toHaveAttribute('data-theme', 'atempo-claro')
    await expectSingleClaim(window)
    await expectTrimester(window)
    await expectLoginFields(window)
    await expectPanelLeftOfForm(window)
    await expect(window.getByRole('button', { name: /tema|theme/i })).toHaveCount(0)
    await expect(window).toHaveScreenshot('login-claro.png', { animations: 'disabled' })
  })
})

test('shows an error when the email has no email shape', async () => {
  await withApp(async (window) => {
    await window.getByLabel('Correo').fill('ana')
    await window.getByLabel('Contraseña').fill('secreta')
    await window.getByRole('button', { name: 'Entrar' }).click()

    await expect(window.getByText('El correo no tiene una forma válida.')).toBeVisible()
    await expectNoAlert(window)
  })
})

test.describe('Auth0 login with an unverified email', () => {
  let vite: ViteDevServer
  let url: string

  test.use({ locale: 'es-ES' })

  test.beforeAll(async () => {
    const renderer = (electronConfig as { renderer: InlineConfig }).renderer
    vite = await createServer({
      ...renderer,
      configFile: false,
      root: resolve('src/renderer'),
      server: { ...renderer.server, host: '127.0.0.1', port: 0 }
    })
    await vite.listen()
    url = `http://127.0.0.1:${(vite.httpServer?.address() as AddressInfo).port}/`
  })

  test.afterAll(async () => {
    await vite?.close()
  })

  test('unverified email asks to verify in Auth0', async ({ page }) => {
    const unverifiedEmail = 'alumna@atempo.test'
    await page.addInitScript(() => {
      const bridge = window as unknown as Record<string, unknown>
      bridge.api = {
        auth: {
          isConfigured: async () => true,
          // El servidor no concede ficha a un correo sin verificar.
          login: async ({ email }: { email: string }) => ({ email, person: null }),
          me: async () => null,
          logout: async () => undefined
        },
        router: { request: async () => ({ kind: 'response', status: 401, body: null }) }
      }
    })
    await page.goto(`${url}?apiTransport=http`)

    await page.getByLabel('Correo', { exact: true }).fill(unverifiedEmail)
    await page.getByLabel('Contraseña', { exact: true }).fill('test-password')
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()

    await expect(
      page.getByText('Verifica tu correo en Auth0 y vuelve a entrar.', { exact: false })
    ).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Secciones' })).toHaveCount(0)
    await expectLoginFields(page)
  })
})
