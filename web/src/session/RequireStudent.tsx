import { Navigate } from '@tanstack/react-router'
import { useStudentAccountsStore } from '../student/studentAccounts'
import { useSessionStore } from './sessionStore'

// Las pantallas del alumno solo se ven con la sesión abierta.
export function RequireStudent({
  children,
  allowUnloadedAccount = false
}: {
  children: React.ReactNode
  allowUnloadedAccount?: boolean
}): React.JSX.Element {
  const email = useSessionStore((state) => state.email)
  const profile = useSessionStore((state) => state.profile)
  const historyLoadStatus = useStudentAccountsStore((state) => state.historyLoadStatus)
  const studentExists = useStudentAccountsStore(
    (state) => email !== null && state.findByEmail(email) !== undefined
  )
  if (profile === 'admin') return <Navigate to="/admin" replace />
  if (profile !== 'student' || email === null) return <Navigate to="/" replace />
  if (studentExists || (allowUnloadedAccount && historyLoadStatus === 'readError')) {
    return <>{children}</>
  }
  if (historyLoadStatus === 'readError') return <Navigate to="/student/history" search={{}} replace />
  return <Navigate to="/" replace />
}
