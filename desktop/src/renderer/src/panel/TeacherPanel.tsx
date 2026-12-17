import { Navigate } from '@tanstack/react-router'
import { PanelScreen } from './PanelScreen'
import { useSessionStore } from '../session/sessionStore'

export function TeacherPanel(): React.JSX.Element | null {
  const authConfigured = useSessionStore((state) => state.authConfigured)
  const profile = useSessionStore((state) => state.profile)
  const demoTeacher = useSessionStore((state) => state.demoTeacher)

  if (authConfigured === null) return null
  if (authConfigured && profile !== 'teacher') return <Navigate to="/" replace />
  return <PanelScreen demoMode={!authConfigured || demoTeacher} />
}
