import { expect, test, type Page } from '@playwright/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { usePanelStore } from '../src/renderer/src/panel/panelStore'
import { classSessions, rosterNames, type SessionMarkBook } from '../src/renderer/src/panel/roster'
import { TrendsView } from '../src/renderer/src/panel/TrendsView'
import { useSpanish } from './pagedLists'
import { launchHiddenElectron } from './helpers/electron'
import {
  buildTrendInput,
  detectTrends,
  hasEnoughData,
  MIN_TREND_RECORDS,
  parseTrends,
  pseudonymizeInput,
  revealAliases,
  type TrendInput,
  type Trends
} from '../src/renderer/src/panel/trends'

const firstStudent = rosterNames[0]
const fifthStudent = rosterNames[4]
const seventhStudent = rosterNames[6]
const tenthStudent = rosterNames[9]

function inputWith(students: string[]): TrendInput {
  return {
    scope: 'class',
    period: { from: '2026-11-02', to: '2026-11-03' },
    records: students.map((student, index) => ({
      student,
      date: index % 2 === 0 ? '2026-11-02' : '2026-11-03',
      status: 'late'
    }))
  }
}

test.describe('pseudonymizeInput', () => {
  test('cambia cada nombre por «alumno N» según su orden en la lista', () => {
    const { input, aliasMap } = pseudonymizeInput(inputWith([firstStudent, tenthStudent]))
    expect(input.records.map((record) => record.student)).toEqual(['alumno 1', 'alumno 10'])
    expect(aliasMap).toEqual({ 'alumno 1': firstStudent, 'alumno 10': tenthStudent })
  })

  test('repite el mismo alias para el mismo alumno y conserva fechas y estados', () => {
    const original = inputWith([firstStudent, firstStudent])
    const { input } = pseudonymizeInput(original)
    expect(input.records.map((record) => record.student)).toEqual(['alumno 1', 'alumno 1'])
    expect(input.records.map((record) => record.date)).toEqual(['2026-11-02', '2026-11-03'])
    expect(input.records.map((record) => record.status)).toEqual(['late', 'late'])
    expect(input.period).toEqual(original.period)
  })

  test('no modifica el input original', () => {
    const original = inputWith([firstStudent])
    pseudonymizeInput(original)
    expect(original.records[0].student).toBe(firstStudent)
  })

  test('lanza si el alumno no está en la lista', () => {
    expect(() => pseudonymizeInput(inputWith(['Nadie Conocido']))).toThrow()
  })

  test('el input de la clase entera no deja ningún nombre real', () => {
    const { input } = pseudonymizeInput(buildTrendInput({ scope: 'class' }))
    const body = JSON.stringify(input)
    for (const name of rosterNames) expect(body).not.toContain(name)
  })
})

test.describe('revealAliases', () => {
  const period = { from: '2026-11-02', to: '2026-11-03' }
  const aliasMap = {
    'alumno 1': firstStudent,
    'alumno 5': fifthStudent,
    'alumno 7': seventhStudent,
    'alumno 10': tenthStudent
  }

  test('«alumno 1» no toca «alumno 10»', () => {
    const trends: Trends = {
      period,
      patterns: [{ title: 'alumno 10 llega tarde', explanation: 'alumno 1 y alumno 10 faltan.' }]
    }
    const revealed = revealAliases(trends, aliasMap)
    expect(revealed.patterns[0].title).toBe(`${tenthStudent} llega tarde`)
    expect(revealed.patterns[0].explanation).toBe(`${firstStudent} y ${tenthStudent} faltan.`)
  })

  test('un número suelto después de un alias no es un alias', () => {
    const trends: Trends = {
      period,
      patterns: [
        {
          title: 'alumno 5 y 2 compañeros llegan tarde',
          explanation: 'alumno 7, 3 de 6 sesiones.'
        }
      ]
    }
    const revealed = revealAliases(trends, aliasMap)
    expect(revealed.patterns[0].title).toBe(`${fifthStudent} y 2 compañeros llegan tarde`)
    expect(revealed.patterns[0].explanation).toBe(`${seventhStudent}, 3 de 6 sesiones.`)
  })

  test('restituye cada alias de una lista con el alias completo', () => {
    const trends: Trends = {
      period,
      patterns: [{ title: 'Faltas', explanation: 'alumno 1, alumno 5 y alumno 10 faltan.' }]
    }
    const revealed = revealAliases(trends, aliasMap)
    expect(revealed.patterns[0].explanation).toBe(
      `${firstStudent}, ${fifthStudent} y ${tenthStudent} faltan.`
    )
  })

  test('deja intacto un alias que no está en el mapa y conserva el periodo', () => {
    const trends: Trends = {
      period,
      patterns: [{ title: 'alumno 99 falta', explanation: 'Sin cambios.' }]
    }
    const revealed = revealAliases(trends, aliasMap)
    expect(revealed.patterns[0].title).toBe('alumno 99 falta')
    expect(revealed.period).toEqual(period)
  })
})

test('no envía nombres a la IA y los restituye en la vista', async () => {
  const sent: string[] = []
  const input = buildTrendInput({ scope: 'class' })
  const { input: aliased, aliasMap } = pseudonymizeInput(input)
  // Respuesta que nombra a los alumnos con alias, como pide el prompt.
  const answer = {
    period: { from: '2026-11-02', to: '2026-11-03' },
    patterns: [{ title: 'alumno 1 llega tarde', explanation: 'alumno 10 también.' }]
  }
  const router = {
    request: async (request: { body?: unknown }) => {
      sent.push(JSON.stringify(request.body))
      return { kind: 'response', status: 200, body: answer }
    }
  }
  Object.assign(globalThis, { window: { api: { router } } })
  try {
    const trends = revealAliases(await detectTrends(aliased), aliasMap)
    expect(sent).toHaveLength(1)
    for (const name of rosterNames) expect(sent[0]).not.toContain(name)
    expect(sent[0]).not.toContain('@')
    expect(sent[0]).toContain('alumno 1')
    const forbidden = [...Object.keys(JSON.parse(sent[0]))]
    expect(forbidden.sort()).toEqual(['records', 'scope'])
    expect(trends.patterns[0].title).toBe(`${firstStudent} llega tarde`)
    expect(trends.patterns[0].explanation).toBe(`${tenthStudent} también.`)
  } finally {
    Reflect.deleteProperty(globalThis, 'window')
  }
})

const validPeriod = { from: '2026-11-02', to: '2026-11-10' }
const validPattern = { title: 'Llega tarde', explanation: 'Los lunes.' }

test.describe('parseTrends', () => {
  test('acepta una respuesta con la forma de Trends y recorta los textos', () => {
    const trends = parseTrends({
      period: validPeriod,
      patterns: [{ title: ' Llega tarde ', explanation: ' Los lunes. ' }]
    })
    expect(trends).toEqual({ period: validPeriod, patterns: [validPattern] })
  })

  test('acepta una lista de patrones vacía', () => {
    expect(parseTrends({ period: validPeriod, patterns: [] }).patterns).toEqual([])
  })

  for (const response of [
    null,
    'texto',
    [],
    {},
    { period: validPeriod },
    { patterns: [] },
    { period: validPeriod, patterns: 'no' },
    { period: validPeriod, patterns: [{ title: 'sin explicación' }] },
    { period: validPeriod, patterns: [{ title: ' ', explanation: 'vacío' }] },
    { period: validPeriod, patterns: [null] },
    { period: { from: '2026-11-02' }, patterns: [] },
    { period: { from: '02/11/2026', to: '10/11/2026' }, patterns: [] }
  ]) {
    test(`rechaza ${JSON.stringify(response)}`, () => {
      expect(() => parseTrends(response)).toThrow()
    })
  }

  // CB-05: los mismos casos que parseDateOnly en sdk/src/domain/scalars.spec.ts.
  for (const date of ['2026-13-45', '2026-02-30', '2027-02-29']) {
    test(`rechaza en period.from la fecha inexistente ${date}`, () => {
      expect(() =>
        parseTrends({ period: { from: date, to: '2026-11-10' }, patterns: [] })
      ).toThrow()
    })
    test(`rechaza en period.to la fecha inexistente ${date}`, () => {
      expect(() =>
        parseTrends({ period: { from: '2026-11-02', to: date }, patterns: [] })
      ).toThrow()
    })
  }

  test('acepta el 29 de febrero de un año bisiesto (2028-02-29)', () => {
    const period = { from: '2028-02-29', to: '2028-02-29' }
    expect(parseTrends({ period, patterns: [] }).period).toEqual(period)
  })
})

test.describe('hasEnoughData', () => {
  const record = (date: string): TrendInput['records'][number] => ({
    student: rosterNames[0],
    date,
    status: 'present'
  })
  const days = ['2026-11-02', '2026-11-03', '2026-11-05', '2026-11-06']

  test('clase: exige 4 sesiones distintas, no 4 registros', () => {
    const sameDay = Array.from({ length: 10 }, () => record(days[0]))
    expect(hasEnoughData({ scope: 'class', period: null, records: sameDay })).toBe(false)
    const three = days.slice(0, MIN_TREND_RECORDS - 1).map(record)
    expect(hasEnoughData({ scope: 'class', period: null, records: three })).toBe(false)
    const four = days.slice(0, MIN_TREND_RECORDS).map(record)
    expect(hasEnoughData({ scope: 'class', period: null, records: four })).toBe(true)
  })

  test('alumno: exige 4 registros', () => {
    const three = days.slice(0, 3).map(record)
    expect(hasEnoughData({ scope: 'student', period: null, records: three })).toBe(false)
    expect(hasEnoughData({ scope: 'student', period: null, records: days.map(record) })).toBe(true)
  })

  test('sin registros no hay datos suficientes', () => {
    expect(hasEnoughData({ scope: 'class', period: null, records: [] })).toBe(false)
    expect(hasEnoughData({ scope: 'student', period: null, records: [] })).toBe(false)
  })
})

test.describe('buildTrendInput', () => {
  const heldSessions = classSessions.filter((session) => !session.cancel && session.rows !== null)

  test('el periodo va de la primera a la última sesión celebrada', () => {
    const ids = heldSessions.map((session) => session.id).sort()
    const input = buildTrendInput({ scope: 'class' })
    expect(input.period).toEqual({ from: ids[0], to: ids[ids.length - 1] })
  })

  test('las sesiones canceladas no aportan registros ni periodo', () => {
    const cancelled = classSessions.filter((session) => session.cancel).map((session) => session.id)
    expect(cancelled.length).toBeGreaterThan(0)
    const dates = new Set(buildTrendInput({ scope: 'class' }).records.map((r) => r.date))
    for (const id of cancelled) expect(dates.has(id)).toBe(false)
  })

  test('la vista de alumno solo trae los registros de ese alumno', () => {
    const input = buildTrendInput({ scope: 'student', student: firstStudent })
    expect(input.scope).toBe('student')
    expect(input.records.length).toBeGreaterThan(0)
    expect(input.records.every((record) => record.student === firstStudent)).toBe(true)
  })

  test('las marcas del panel mandan sobre las de la sesión', () => {
    const session = heldSessions[0]
    const marks = { [session.id]: { [firstStudent]: 'ausente' as const } }
    const input = buildTrendInput({ scope: 'student', student: firstStudent }, marks)
    expect(input.records.find((record) => record.date === session.id)?.status).toBe('absent')
  })

  test('sin sesiones con registros el periodo es null', () => {
    const input = buildTrendInput({ scope: 'student', student: 'Nadie Conocido' })
    expect(input.records).toEqual([])
    expect(input.period).toBeNull()
  })
})

test.describe('detectTrends (canal con el router)', () => {
  const input = buildTrendInput({ scope: 'class' })
  const withRouter = async (
    request: (body: unknown) => Promise<unknown>,
    run: () => Promise<void>
  ): Promise<void> => {
    Object.assign(globalThis, { window: { api: { router: { request } } } })
    try {
      await run()
    } finally {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }

  test('envía POST /trends con scope y records y valida la respuesta', async () => {
    let sent: unknown
    await withRouter(
      async (request) => {
        sent = request
        return {
          kind: 'response',
          status: 200,
          body: { period: validPeriod, patterns: [validPattern] }
        }
      },
      async () => {
        expect(await detectTrends(input)).toEqual({ period: validPeriod, patterns: [validPattern] })
      }
    )
    expect(sent).toEqual({
      method: 'POST',
      path: '/trends',
      body: { scope: input.scope, records: input.records }
    })
  })

  test('lanza si el servidor no responde', async () => {
    await withRouter(
      async () => ({ kind: 'no-response', reason: 'network' }),
      async () => {
        await expect(detectTrends(input)).rejects.toThrow()
      }
    )
  })

  test('lanza si el servidor responde con error', async () => {
    await withRouter(
      async () => ({ kind: 'response', status: 502, body: {} }),
      async () => {
        await expect(detectTrends(input)).rejects.toThrow('502')
      }
    )
  })

  test('lanza con una respuesta ilegible (CB-04)', async () => {
    await withRouter(
      async () => ({ kind: 'response', status: 200, body: { patterns: 'no' } }),
      async () => {
        await expect(detectTrends(input)).rejects.toThrow()
      }
    )
  })

  test('lanza con fechas inexistentes en el periodo (CB-05)', async () => {
    await withRouter(
      async () => ({
        kind: 'response',
        status: 200,
        body: { period: { from: '2026-02-30', to: '2026-11-10' }, patterns: [] }
      }),
      async () => {
        await expect(detectTrends(input)).rejects.toThrow()
      }
    )
  })

  test('lanza si no hay canal con el servidor', async () => {
    await expect(detectTrends(input)).rejects.toThrow()
  })
})

// UI con Electron oculto. El router se sustituye en el proceso principal: el
// renderer usa su canal real (window.api.router.request) y no sabe del cambio.
type FakeMode = 'ok' | 'fail' | 'unreadable'

type HiddenApp = Awaited<ReturnType<typeof launchHiddenElectron>>

async function installFakeRouter(app: HiddenApp): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const state = globalThis as unknown as {
      __trendsMode: string
      __trendsBodies: unknown[]
    }
    state.__trendsMode = 'ok'
    state.__trendsBodies = []
    ipcMain.removeHandler('api:request')
    ipcMain.handle('api:request', (_event, request: { path: string; body: unknown }) => {
      state.__trendsBodies.push(request.body)
      if (state.__trendsMode === 'fail') return { kind: 'response', status: 502, body: {} }
      if (state.__trendsMode === 'unreadable') {
        return { kind: 'response', status: 200, body: { patterns: 'no' } }
      }
      const body = request.body as {
        scope: string
        records: { student: string; date: string }[]
      }
      const dates = body.records.map((record) => record.date).sort()
      const period = { from: dates[0], to: dates[dates.length - 1] }
      const alias = body.records[0].student
      const patterns =
        body.scope === 'class'
          ? [
              {
                title: 'La clase baja en las últimas semanas',
                explanation: `${alias} llega tarde.`
              }
            ]
          : [{ title: `${alias} llega tarde los lunes`, explanation: 'Se repite cada semana.' }]
      return { kind: 'response', status: 200, body: { period, patterns } }
    })
  })
}

const setFakeMode = (app: HiddenApp, mode: FakeMode): Promise<void> =>
  app.evaluate((_electron, value) => {
    ;(globalThis as unknown as { __trendsMode: string }).__trendsMode = value
  }, mode)

const sentBodies = (app: HiddenApp): Promise<unknown[]> =>
  app.evaluate(() => (globalThis as unknown as { __trendsBodies: unknown[] }).__trendsBodies)

async function withTrends(run: (window: Page, app: HiddenApp) => Promise<void>): Promise<void> {
  const app = await launchHiddenElectron()
  try {
    const window = await app.firstWindow()
    await window.setViewportSize({ width: 1440, height: 900 })
    await window.evaluate(() => document.fonts.ready)
    await installFakeRouter(app)
    await expect(window.getByRole('button', { name: 'Entrar' })).toBeVisible()
    await window.evaluate(() => {
      globalThis.location.hash = '#/teacher/panel'
    })
    await expect(window.getByRole('heading', { level: 1, name: 'Hoy' })).toBeVisible()
    await window
      .getByRole('navigation', { name: 'Secciones' })
      .getByRole('button', { name: 'Estadísticas' })
      .click()
    await expect(window.getByRole('heading', { level: 1, name: 'Estadísticas' })).toBeVisible()
    await window.getByRole('tab', { name: 'Tendencias' }).click()
    await run(window, app)
  } finally {
    await app.close()
  }
}

const periodText = /Periodo analizado: .*2 nov 2026.*10 nov 2026/

test.describe('Tendencias con datos insuficientes', () => {
  const student = 'Diego Molero'
  // renderToStaticMarkup lee el estado inicial del store, no el actual: se cambia ese objeto
  // y se restaura al acabar.
  const initialState = usePanelStore.getInitialState()
  const original = {
    sessionMarks: initialState.sessionMarks,
    trendsScope: initialState.trendsScope,
    trendsStudent: initialState.trendsStudent
  }

  test.beforeEach(useSpanish)
  test.afterEach(() => Object.assign(initialState, original))

  // Deja al alumno con 3 registros: las marcas pendientes no cuentan.
  function pendingMarksLeavingThreeRecords(): SessionMarkBook {
    const marks: SessionMarkBook = {}
    const heldSessions = classSessions.filter(
      (session) => !session.cancel && session.rows?.some((row) => row.name === student)
    )
    for (const session of heldSessions.slice(0, heldSessions.length - 3)) {
      marks[session.id] = { [student]: 'pendiente' }
    }
    return marks
  }

  test('avisa de datos insuficientes', () => {
    const sessionMarks = pendingMarksLeavingThreeRecords()
    const input = buildTrendInput({ scope: 'student', student }, sessionMarks)
    expect(input.records).toHaveLength(MIN_TREND_RECORDS - 1)

    Object.assign(initialState, { sessionMarks, trendsScope: 'student', trendsStudent: student })
    const html = renderToStaticMarkup(createElement(TrendsView))

    expect(html).toContain(
      'No hay suficiente información para detectar tendencias. Hacen falta al menos 4 registros.'
    )
    expect(html).not.toContain('<h3')
    expect(html).not.toContain('role="alert"')
    expect(html).not.toContain('Periodo analizado')
  })
})

test.describe('Tendencias en Electron oculto', () => {
  test.describe.configure({ timeout: 60_000 })

  test('muestra patrones y periodo de la clase', async () => {
    await withTrends(async (window) => {
      await expect(window.getByRole('heading', { level: 3 })).toHaveText([
        'La clase baja en las últimas semanas'
      ])
      await expect(window.getByText(periodText)).toBeVisible()
      await expect(window.getByRole('status')).toHaveCount(0)
    })
  })

  test('muestra patrones y periodo de un alumno', async () => {
    await withTrends(async (window) => {
      await window.getByRole('button', { name: 'Alumno' }).click()
      await window.getByRole('combobox').selectOption('Diego Molero')
      await expect(window.getByRole('heading', { level: 3 })).toHaveText([
        'Diego Molero llega tarde los lunes'
      ])
      await expect(window.getByText(periodText)).toBeVisible()
      await expect(window.getByText('La clase baja')).toHaveCount(0)
    })
  })

  test('cambia los patrones al elegir otro alumno', async () => {
    await withTrends(async (window) => {
      await window.getByRole('button', { name: 'Alumno' }).click()
      const select = window.getByRole('combobox')
      await select.selectOption('Diego Molero')
      await expect(window.getByRole('heading', { level: 3 })).toHaveText([
        'Diego Molero llega tarde los lunes'
      ])
      await select.selectOption('Victor Chang')
      await expect(window.getByRole('heading', { level: 3 })).toHaveText([
        'Victor Chang llega tarde los lunes'
      ])
      await expect(window.getByText(periodText)).toBeVisible()
    })
  })

  test('avisa del error y permite reintentar', async () => {
    await withTrends(async (window, app) => {
      await expect(window.getByRole('heading', { level: 3 })).toHaveCount(1)
      await setFakeMode(app, 'fail')
      await window.getByRole('button', { name: 'Alumno' }).click()
      await expect(window.getByRole('alert')).toContainText(
        'No se han podido detectar las tendencias.'
      )
      await expect(window.getByRole('heading', { level: 3 })).toHaveCount(0)
      await setFakeMode(app, 'ok')
      await window.getByRole('button', { name: 'Reintentar' }).click()
      await expect(window.getByRole('alert')).toHaveCount(0)
      await expect(window.getByRole('heading', { level: 3 })).toHaveCount(1)
    })
  })

  test('trata una respuesta ilegible como fallo y no inventa patrones (CB-04)', async () => {
    await withTrends(async (window, app) => {
      await setFakeMode(app, 'unreadable')
      await window.getByRole('button', { name: 'Alumno' }).click()
      await expect(window.getByRole('alert')).toBeVisible()
      await expect(window.getByRole('button', { name: 'Reintentar' })).toBeVisible()
      await expect(window.getByRole('heading', { level: 3 })).toHaveCount(0)
    })
  })

  test('el cuerpo enviado al router no lleva nombres y la vista los restituye', async () => {
    await withTrends(async (window, app) => {
      await window.getByRole('button', { name: 'Alumno' }).click()
      await window.getByRole('combobox').selectOption('Diego Molero')
      await expect(window.getByRole('heading', { level: 3 })).toHaveText([
        'Diego Molero llega tarde los lunes'
      ])
      const bodies = JSON.stringify(await sentBodies(app))
      for (const name of rosterNames) expect(bodies).not.toContain(name)
      expect(bodies).not.toContain('@')
      expect(bodies).toContain('alumno 1')
    })
  })

  test('alterna entre la tabla y Tendencias', async () => {
    await withTrends(async (window) => {
      await expect(window.getByRole('tab', { name: 'Tendencias' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await window.getByRole('tab', { name: 'Tabla' }).click()
      await expect(window.getByRole('heading', { name: 'Tendencias', level: 2 })).toHaveCount(0)
      await window.getByRole('tab', { name: 'Tendencias' }).click()
      await expect(window.getByRole('heading', { name: 'Tendencias', level: 2 })).toBeVisible()
    })
  })
})
