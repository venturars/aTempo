import { createServer, request as proxyRequest, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { activeStudentPerson } from './studentHistoryTestData'

export const lanAddress = '192.0.2.1'
export const lanAdminEmail = 'profesor@atempo.test'
export const lanStudentEmail = 'ada.lopez@clase.test'
export const lanRegisteredEmail = 'nora@escuela.example'

type Authentication = 'login' | 'register'
type CookieWrite = { operation: Authentication | 'logout'; access: string | undefined }
type LanCookieOptions = {
  holdLogoutBody?: boolean
  holdAuthenticationBody?: Authentication
  holdRegistrationError?: 400 | 409
  rejectLogin?: boolean
  registeredSessionPerson?: () => unknown
}
type LanCookieServer = {
  origin: string
  refreshRequested: Promise<ServerResponse>
  refreshClosed: Promise<void>
  logoutRequested: Promise<ServerResponse>
  authenticationRequested: Promise<ServerResponse>
  refreshRequests: number
  writes: CookieWrite[]
  startRefreshResponse: (response: ServerResponse) => void
  rejectRefresh: (response: ServerResponse) => void
  close: () => Promise<void>
}

function cookie(name: string, value: string): string {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax${value ? '' : '; Max-Age=0'}`
}

function send(
  response: ServerResponse,
  status: number,
  body: unknown,
  cookies: string[] = []
): void {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Set-Cookie': cookies })
  response.end(JSON.stringify(body))
}

export async function startLanCookieServer(
  webUrl: string,
  adminPerson: unknown,
  {
    holdLogoutBody,
    holdAuthenticationBody,
    holdRegistrationError,
    rejectLogin,
    registeredSessionPerson
  }: LanCookieOptions = {}
): Promise<LanCookieServer> {
  const heldRefresh = Promise.withResolvers<ServerResponse>()
  const closedRefresh = Promise.withResolvers<void>()
  const heldLogout = Promise.withResolvers<ServerResponse>()
  const heldAuthentication = Promise.withResolvers<ServerResponse>()
  let refreshRequests = 0
  const writes: CookieWrite[] = []
  const admin = { email: lanAdminEmail, profile: 'admin', person: adminPerson }
  const student = {
    email: lanStudentEmail,
    profile: 'student',
    person: activeStudentPerson(lanStudentEmail, 'Ada', 'López')
  }
  const server = createServer((request, response) => {
    const url = new URL(request.url!, webUrl)
    const access = /(?:^|;\s*)atempo_access=([^;]+)/.exec(request.headers.cookie ?? '')?.[1]
    switch (url.pathname) {
      case '/api/auth/signup-capabilities':
        send(response, 200, { recoveryProof: true })
        return
      case '/api/auth/me':
        if (access === 'student-access') send(response, 200, student)
        else if (access === 'admin-access' || access === 'renewed-admin') send(response, 200, admin)
        else if (access === 'registered-access') {
          const person = registeredSessionPerson?.()
          if (person) send(response, 200, { email: lanRegisteredEmail, profile: 'admin', person })
          else send(response, 401, { code: 'INVALID_CREDENTIALS' })
        } else send(response, 401, { code: 'INVALID_TOKEN' })
        return
      case '/api/auth/refresh':
        request.resume()
        refreshRequests += 1
        if (!/(?:^|;\s*)atempo_refresh=admin-refresh(?:;|$)/.test(request.headers.cookie ?? '')) {
          send(response, 401, { code: 'INVALID_TOKEN' })
          return
        }
        response.once('close', closedRefresh.resolve)
        heldRefresh.resolve(response)
        return
      case '/api/auth/login':
      case '/api/auth/register': {
        request.resume()
        const operation = url.pathname.endsWith('/register') ? 'register' : 'login'
        writes.push({ operation, access })
        if (operation === 'login' && rejectLogin) {
          send(response, 401, { code: 'INVALID_CREDENTIALS' })
          return
        }
        const registration = operation === 'register'
        if (registration && holdRegistrationError !== undefined) {
          response.writeHead(holdRegistrationError, { 'Content-Type': 'application/json' })
          response.write('{')
          heldAuthentication.resolve(response)
          return
        }
        const status = registration ? 201 : 200
        const account = registration ? 'registered' : 'student'
        const cookies = [
          cookie('atempo_access', `${account}-access`),
          cookie('atempo_refresh', `${account}-refresh`)
        ]
        if (registration) response.setHeader('X-Signup-Recovery-Proof', 'lan-signup-recovery-proof')
        if (holdAuthenticationBody === operation) {
          response.writeHead(status, { 'Content-Type': 'application/json', 'Set-Cookie': cookies })
          response.write('{')
          heldAuthentication.resolve(response)
        } else {
          send(
            response,
            status,
            registration ? { ...admin, email: lanRegisteredEmail, person: null } : student,
            cookies
          )
        }
        return
      }
      case '/api/auth/logout': {
        request.resume()
        writes.push({ operation: 'logout', access })
        const clearedCookies = [cookie('atempo_access', ''), cookie('atempo_refresh', '')]
        if (holdLogoutBody) {
          response.writeHead(200, {
            'Content-Type': 'application/json',
            'Set-Cookie': clearedCookies
          })
          response.write('{')
          heldLogout.resolve(response)
        } else {
          send(response, 200, { success: true }, clearedCookies)
        }
        return
      }
    }

    const upstream = proxyRequest(
      url,
      {
        method: request.method,
        headers: { ...request.headers, host: url.host }
      },
      (result) => {
        response.writeHead(result.statusCode!, result.headers)
        result.pipe(response)
      }
    )
    upstream.on('error', () => response.destroy())
    request.pipe(upstream)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  return {
    origin: `http://${lanAddress}:${(server.address() as AddressInfo).port}`,
    refreshRequested: heldRefresh.promise,
    refreshClosed: closedRefresh.promise,
    logoutRequested: heldLogout.promise,
    authenticationRequested: heldAuthentication.promise,
    get refreshRequests(): number {
      return refreshRequests
    },
    writes,
    startRefreshResponse(response: ServerResponse): void {
      response.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': cookie('atempo_access', 'renewed-admin')
      })
      response.write('{')
    },
    rejectRefresh(response: ServerResponse): void {
      send(response, 401, { code: 'INVALID_TOKEN' }, [
        cookie('atempo_access', ''),
        cookie('atempo_refresh', '')
      ])
    },
    close(): Promise<void> {
      server.closeAllConnections()
      return new Promise((resolve) => server.close(() => resolve()))
    }
  }
}
