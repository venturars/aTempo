import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'

export default defineConfig(({ mode }) => ({
  define: {
    __ATEMPO_API_BASE_URL__: JSON.stringify(
      loadEnv(mode, process.cwd(), 'VITE_').VITE_API_BASE_URL || '/api',
    ),
  },
  server: {
    proxy: {
      '/api': {
        target: `http://localhost:${process.env.ATEMPO_API_ROUTER_PORT ?? '3000'}`,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
    fs: {
      allow: [resolve(import.meta.dirname, '..')],
    },
  },
  // atempo-ui se instala con file: y cambia con el repositorio. Si Vite lo empaquetara en
  // node_modules/.vite, seguiría sirviendo la versión vieja hasta borrar esa caché.
  optimizeDeps: {
    exclude: ['atempo-ui'],
  },
  plugins: [
    tanstackRouter({
      target: 'react',
      routesDirectory: resolve('src/routes'),
      generatedRouteTree: resolve('src/routeTree.gen.ts'),
    }),
    react(),
    tailwindcss(),
  ],
}))
