import './demoReset'
import './styles/app.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createRouter, RouterProvider } from '@tanstack/react-router'
import { readTheme } from './session/sessionStore'
import { routeTree } from './routeTree.gen'
import { removeLocalNotices } from './student/notice/studentNotices'

removeLocalNotices()
document.documentElement.setAttribute('data-theme', readTheme())

const router = createRouter({ routeTree, caseSensitive: true })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
)
