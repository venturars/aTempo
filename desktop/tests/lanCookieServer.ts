import { createServer, request as proxyRequest, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export const lanAddress = '192.0.2.1'
export const lanAdminEmail = 'profesor@atempo.test'
export const lanStudentEmail = 'ada.lopez@clase.test'

type CookieWrite = { operation: 'login' | 'logout'; access: string | undefined }
type LanCookieServer = {
  origin: string
  refreshRequested: Promise<ServerResponse>
  refreshClosed: Promise<void>
  logoutRequested: Promise<ServerResponse>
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
  { holdLogoutBody = false }: { holdLogoutBody?: boolean } = {}
): Promise<LanCookieServer> {
  const heldRefresh = Promise.withResolvers<ServerResponse>()
  const closedRefresh = Promise.withResolvers<void>()
  const heldLogout = Promise.withResolvers<ServerResponse>()
  let refreshRequests = 0
  const writes: CookieWrite[] = []
  const admin = { email: lanAdminEmail, profile: 'admin', person: adminPerson }
  const student = { email: lanStudentEmail, profile: 'student', person: null }
  const server = createServer((request, response) => {
    const url = new URL(request.url!, webUrl)
    const access = /(?:^|;\s*)atempo_access=([^;]+)/.exec(request.headers.cookie ?? '')?.[1]
    switch (url.pathname) {
      case '/api/auth/me':
        if (access === 'student-access') send(response, 200, student)
        else if (access === 'admin-access' || access === 'renewed-admin') send(response, 200, admin)
        else send(response, 401, { code: 'INVALID_TOKEN' })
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
        request.resume()
        writes.push({ operation: 'login', access })
        send(response, 200, student, [
          cookie('atempo_access', 'student-access'),
          cookie('atempo_refresh', 'student-refresh')
        ])
        return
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
