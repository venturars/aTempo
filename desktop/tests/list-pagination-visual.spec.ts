import { expect, test, type Page } from '@playwright/test'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { lists, useSpanish, type PagedList } from './pagedLists'

const styleFolders = {
  desktop: join(__dirname, '../out/renderer/assets'),
  web: join(__dirname, '../../web/dist/assets')
}

// test:visual construye las dos apps antes de las pruebas: sus estilos son los de la app real.
function builtStyles(folder: string): string {
  const css = readdirSync(folder).find((file) => file.endsWith('.css'))
  if (css === undefined) {
    throw new Error(`No CSS in ${folder}: build the app first`)
  }
  return pathToFileURL(join(folder, css)).href
}

async function capture(page: Page, list: PagedList): Promise<void> {
  const folder = styleFolders[list.app]
  const html = renderToStaticMarkup(list.render())
  const file = test.info().outputPath(`pagination-${list.name}.html`)
  writeFileSync(
    file,
    `<!doctype html><html lang="es" data-theme="atempo-oscuro"><head><meta charset="utf-8">` +
      `<link rel="stylesheet" href="${builtStyles(folder)}"></head>` +
      `<body><main class="w-[56rem] bg-base-200 p-6">${html}</main></body></html>`
  )
  await page.goto(pathToFileURL(file).href)
  await page.evaluate(() => document.fonts.ready)
  await expect(page.locator('main')).toHaveScreenshot(
    `pagination-${list.snapshotName ?? list.name}.png`,
    { animations: 'disabled' }
  )
}

test.describe('pagination of every list', () => {
  test.beforeEach(useSpanish)

  test('matches each list with its pages', async ({ page }) => {
    test.skip(process.platform !== 'darwin', 'Las capturas de referencia son de macOS.')
    for (const list of lists) {
      await capture(page, list)
    }
  })
})
