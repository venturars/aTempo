import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'

export type Request = { method: string; url: string; authorization: string | null; body: unknown }
export type StubReply = {
  status: number
  body: unknown
  delay?: number
  waitFor?: Promise<void>
}
export type Handler = (request: Request) => StubReply | null

export type Stub = { url: string; requests: Request[]; close: () => Promise<void> }

export async function startStub(handle: Handler): Promise<Stub> {
  const requests: Request[] = []
  const server: Server = createServer((incoming: IncomingMessage, outgoing: ServerResponse) => {
    let raw = ''
    incoming.on('data', (chunk) => {
      raw += chunk
    })
    incoming.on('end', () => {
      const request = {
        method: incoming.method ?? '',
        url: incoming.url ?? '',
        authorization: incoming.headers.authorization ?? null,
        body: raw === '' ? undefined : JSON.parse(raw)
      }
      requests.push(request)
      const reply = handle(request)
      if (reply === null) {
        outgoing.destroy()
        return
      }
      const { status, body, delay = 0, waitFor } = reply
      const send = (): void => {
        if (outgoing.destroyed) return
        outgoing.writeHead(status, { 'Content-Type': 'application/json' })
        outgoing.end(JSON.stringify(body))
      }
      if (waitFor) void waitFor.then(send)
      else setTimeout(send, delay)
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

export async function openBuiltRenderer(
  page: Page,
  language: 'es' | 'en' = 'es',
  search = '',
  hash = '#/'
): Promise<void> {
  await page.addInitScript((lang) => localStorage.setItem('atempo-lang', lang), language)
  await page.route('http://desktop.test/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/')
      return route.fulfill({ path: resolve(__dirname, '../../out/renderer/index.html') })
    if (/^\/assets\/[^/]+$/.test(path)) {
      return route.fulfill({ path: resolve(__dirname, '../../out/renderer', `.${path}`) })
    }
    return route.abort()
  })
  await page.goto(`http://desktop.test/${search}${hash}`)
}
