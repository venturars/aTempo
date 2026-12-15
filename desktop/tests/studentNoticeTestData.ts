import type { BrowserContext, Route } from '@playwright/test'
import type { NoticeSubmission, StudentNotice } from '../../web/src/student/notice/studentNotices'
import { studentHistoryHeaders } from './studentHistoryTestData'

// Un router simulado para los avisos del alumno: guarda lo que llega y responde como el servidor.
export type NoticeServer = {
  notices: StudentNotice[]
  // Cada cuerpo POST que llega, tal como lo envía la web.
  sent: Array<NoticeSubmission & { expected_email: string }>
  // La siguiente escritura se guarda, pero la respuesta no llega al cliente.
  loseNextResponse: boolean
}

export function createNoticeServer(notices: StudentNotice[] = []): NoticeServer {
  return { notices: [...notices], sent: [], loseNextResponse: false }
}

// Más reciente primero: por fecha de clase y, dentro de cada día, por recepción.
function sortedNotices(notices: StudentNotice[]): StudentNotice[] {
  return [...notices].sort((a, b) =>
    a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)
  )
}

function sameContent(saved: StudentNotice, fields: NoticeSubmission): boolean {
  return (
    saved.kind === fields.kind &&
    saved.date === fields.date &&
    saved.arrivalTime === (fields.arrivalTime ?? null) &&
    saved.reason === (fields.reason ?? null)
  )
}

async function answerPost(route: Route, server: NoticeServer): Promise<void> {
  const body = route.request().postDataJSON() as NoticeSubmission & { expected_email: string }
  server.sent.push(body)
  const fields: NoticeSubmission = {
    id: body.id,
    kind: body.kind,
    date: body.date,
    arrivalTime: body.arrivalTime,
    reason: body.reason
  }
  const saved = server.notices.find((notice) => notice.id === fields.id)
  if (saved !== undefined) {
    if (!sameContent(saved, fields)) {
      return route.fulfill({ status: 409, json: { code: 'NOTICE_ID_TAKEN' } })
    }
    return route.fulfill({ status: 200, json: saved })
  }
  const notice: StudentNotice = {
    id: fields.id,
    kind: fields.kind,
    date: fields.date,
    arrivalTime: fields.kind === 'late' ? (fields.arrivalTime ?? null) : null,
    reason: fields.reason ?? null,
    createdAt: new Date().toISOString()
  }
  server.notices.push(notice)
  if (server.loseNextResponse) {
    server.loseNextResponse = false
    return route.abort()
  }
  return route.fulfill({ status: 201, json: notice })
}

// Quien tiene la cookie de sesión: Ada, salvo las cookies de Diego que usan las pruebas de cambio de cuenta.
function studentOfCookie(route: Route): string {
  const cookie = route.request().headers().cookie ?? ''
  return /(?:^|;\s*)atempo_access=(?:test-)?diego(?:;|$)/.test(cookie)
    ? 'diego-molero@atempo.test'
    : 'ada.lopez@clase.test'
}

// Registra las rutas de /api/students/me/notices. Las pruebas pueden sobrescribirlas
// con su propio context.route y llamar a route.fallback() para lo que no les toca.
export async function mockStudentNotices(
  context: BrowserContext,
  server: NoticeServer = createNoticeServer(),
  emailFor: (route: Route) => string = studentOfCookie
): Promise<NoticeServer> {
  await context.route(/\/api\/students\/me\/notices$/, async (route) => {
    if (route.request().method() === 'POST') return answerPost(route, server)
    return route.fulfill({
      json: sortedNotices(server.notices),
      headers: studentHistoryHeaders(emailFor(route))
    })
  })
  return server
}
