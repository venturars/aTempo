import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { exampleStudent } from '../src/renderer/src/student/studentExample'

// Router simulado para las pruebas Electron de avisos: responde por HTTP a main.
export const noticeStudentToken = 'test-student-access'
// Distinto de la cuenta de demo (exampleStudent), que el stub responde sin ficha.
export const noticeStudentEmail = 'ada.real@clase.test'

export type RouterRequest = { method: string; path: string; body: Record<string, unknown> }
// null corta la conexión sin respuesta, como un router caído.
export type RouterReply = { status: number; body: unknown } | null
export type RouterStub = {
  url: string
  requests: RouterRequest[]
  close: () => Promise<void>
}

function send(outgoing: ServerResponse, reply: RouterReply): void {
  if (reply === null) {
    outgoing.destroy()
    return
  }
  outgoing.writeHead(reply.status, { 'Content-Type': 'application/json' })
  outgoing.end(JSON.stringify(reply.body))
}

// attempt cuenta las peticiones con el mismo método y ruta, desde 1.
export async function startRouterStub(
  handle: (request: RouterRequest, attempt: number) => RouterReply
): Promise<RouterStub> {
  const requests: RouterRequest[] = []
  // La cuenta que devuelve /auth/me es la que llegó a /auth/login.
  let signedInEmail = noticeStudentEmail
  const server = createServer((incoming: IncomingMessage, outgoing: ServerResponse) => {
    let raw = ''
    incoming.on('data', (chunk) => {
      raw += chunk
    })
    incoming.on('end', () => {
      const path = (incoming.url ?? '').split('?')[0]
      if (path === '/auth/login') {
        const credentials = JSON.parse(raw) as { email?: unknown }
        if (typeof credentials.email === 'string') signedInEmail = credentials.email
        send(outgoing, { status: 200, body: { accessToken: noticeStudentToken } })
        return
      }
      if (path === '/auth/me') {
        // La cuenta de demo llega sin ficha: demoAccount y sin person, como en authenticatedSession.
        if (signedInEmail === exampleStudent.email) {
          send(outgoing, { status: 200, body: { email: signedInEmail, demoAccount: true } })
          return
        }
        send(outgoing, {
          status: 200,
          body: {
            email: signedInEmail,
            person: {
              id: signedInEmail === noticeStudentEmail ? 'notice-student' : 'notice-teacher',
              organization_id: 'notice-organization',
              invitation_status: 'active',
              roles: [signedInEmail === noticeStudentEmail ? 'student' : 'teacher']
            }
          }
        })
        return
      }
      if (incoming.headers.authorization !== `Bearer ${noticeStudentToken}`) {
        send(outgoing, { status: 401, body: {} })
        return
      }
      const request: RouterRequest = {
        method: incoming.method ?? '',
        path,
        body: raw === '' ? {} : (JSON.parse(raw) as Record<string, unknown>)
      }
      requests.push(request)
      const attempt = requests.filter(
        (earlier) => earlier.method === request.method && earlier.path === request.path
      ).length
      send(outgoing, handle(request, attempt))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}

// Cambia ATEMPO_API_ROUTER_URL mientras corre la prueba y lo restaura después.
export async function withRouterUrl<T>(url: string, run: () => Promise<T>): Promise<T> {
  const original = process.env.ATEMPO_API_ROUTER_URL
  process.env.ATEMPO_API_ROUTER_URL = url
  try {
    return await run()
  } finally {
    if (original === undefined) delete process.env.ATEMPO_API_ROUTER_URL
    else process.env.ATEMPO_API_ROUTER_URL = original
  }
}
