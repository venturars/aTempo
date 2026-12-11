import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createServer, type ViteDevServer } from 'vite'

const appRoot = resolve(__dirname, '../..')

let server: ViteDevServer | undefined

export async function interactiveStudentJustificationsUrl(): Promise<string> {
  if (server === undefined) {
    server = await createServer({
      configFile: false,
      root: resolve(__dirname),
      plugins: [react(), tailwindcss()],
      resolve: {
        alias: {
          '@renderer': resolve(appRoot, 'src/renderer/src'),
          '@web': resolve(appRoot, '../web/src')
        },
        dedupe: ['react', 'react-dom', 'zustand', '@tanstack/react-router', 'atempo-ui']
      },
      optimizeDeps: { exclude: ['atempo-ui'] },
      server: {
        host: '127.0.0.1',
        strictPort: false,
        port: 0,
        fs: { allow: [resolve(appRoot, '..')] }
      }
    })
    await server.listen()
  }
  const origin = server.resolvedUrls?.local[0]
  if (origin === undefined) {
    throw new Error('Interactive justifications harness has no URL')
  }
  return new URL('interactive-student-justifications.html', origin).href
}

export async function closeInteractiveStudentJustificationsServer(): Promise<void> {
  await server?.close()
  server = undefined
}