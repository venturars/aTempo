import { useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import type { TextKey } from '../../lang/messages'
import { useText } from '../../lang/useText'
import { useSessionStore } from '../../session/sessionStore'
import { useStudentAttendancesStore } from '../history/studentAttendancesStore'
import { useFlashStore } from '../flashStore'
import { flowTopWithoutHeader } from '../flowLayout'
import {
  checkInWithCode,
  isCurrentCheckInSession,
  readCheckInSession,
  type CheckInOutcome,
  type CheckInProblem
} from './checkInApi'
import { rememberCheckIn } from './pendingCheckIn'

// Aquí llega el alumno al escanear el QR de clase con la cámara del móvil:
// /student/check-in?code=ATEMPO-CLASE-1109-123456
// Con la sesión abierta, manda el código al servidor, que registra la llegada.
// Sin sesión, guarda el código y lleva a entrar; al terminar vuelve aquí con él.
// Qué se enseña si no se ha podido registrar.
const problemText: Record<
  Exclude<CheckInProblem, 'signed-out'>,
  { title: TextKey; body: TextKey }
> = {
  expired: { title: 'checkIn.expired.title', body: 'checkIn.expired.body' },
  'wrong-class': { title: 'checkIn.wrongClass.title', body: 'checkIn.wrongClass.body' },
  'not-enrolled': { title: 'checkIn.notEnrolled.title', body: 'checkIn.notEnrolled.body' },
  'already-marked': { title: 'checkIn.alreadyMarked.title', body: 'checkIn.alreadyMarked.body' },
  unavailable: { title: 'checkIn.unavailable.title', body: 'checkIn.unavailable.body' }
}

const qrAttemptSessions = new WeakMap<
  ReturnType<typeof useRouter>,
  { code: string; sessionVersion: number }
>()

export function CheckInScreen({ code }: { code: string }): React.JSX.Element {
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  return <CheckInView key={`${sessionVersion}:${code}`} code={code} />
}

function CheckInView({ code }: { code: string }): React.JSX.Element | null {
  const t = useText()
  const router = useRouter()
  const navigate = useNavigate()
  const viewActive = useRef(false)
  const request = useRef<{
    session: ReturnType<typeof readCheckInSession>
    result: Promise<CheckInOutcome>
  } | null>(null)
  const [problem, setProblem] = useState<Exclude<CheckInProblem, 'signed-out'> | null>(null)

  useLayoutEffect(() => {
    // StrictMode vuelve a suscribir el efecto a la misma petición.
    if (request.current === null) {
      const session = readCheckInSession()
      const attempt = qrAttemptSessions.get(router)
      // Rehidratar puede volver a montar esta misma ubicación con otra cuenta.
      if (attempt?.code === code && attempt.sessionVersion !== session.sessionVersion) {
        void navigate({ to: '/student/dashboard', replace: true }).then(() => {
          if (qrAttemptSessions.get(router) === attempt) qrAttemptSessions.delete(router)
        })
        return
      }
      if (useSessionStore.getState().profile === 'student' && isCurrentCheckInSession(session)) {
        qrAttemptSessions.set(router, { code, sessionVersion: session.sessionVersion })
      }
      request.current = {
        session,
        result: checkInWithCode(code, session, () => viewActive.current)
      }
    }
    let subscribed = true
    viewActive.current = true
    const { session, result } = request.current
    void result.then((outcome) => {
      if (!subscribed || !isCurrentCheckInSession(session) || 'discarded' in outcome) return
      if ('problem' in outcome) {
        if (outcome.problem === 'signed-out') {
          const currentSession = useSessionStore.getState()
          if (currentSession.profile === 'student') currentSession.clearSession()
          rememberCheckIn(code, new Date())
          void navigate({ to: '/', replace: true })
        } else {
          setProblem(outcome.problem)
        }
        return
      }
      if (outcome.result.registered) {
        useStudentAttendancesStore.getState().setConfirmationSessionId(outcome.result.sessionId)
        void navigate({ to: '/student/registered', replace: true })
        return
      }
      useFlashStore.getState().showFlash(outcome.result.message)
      void navigate({ to: '/student/dashboard', replace: true })
    })
    return () => {
      subscribed = false
      viewActive.current = false
      if (
        router.history.location.pathname !== '/student/check-in' &&
        qrAttemptSessions.get(router)?.code === code
      ) {
        qrAttemptSessions.delete(router)
      }
    }
  }, [code, navigate, router])

  if (problem === null) return null

  return (
    <main
      className={`page-enter flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center ${flowTopWithoutHeader}`}
    >
      <h1 className="text-2xl font-semibold tracking-tight">{t(problemText[problem].title)}</h1>
      <p className="max-w-xs text-base text-base-content/60">{t(problemText[problem].body)}</p>
      <Link
        className="btn btn-primary btn-lg mt-5 w-full max-w-xs"
        to="/student/scan"
        search={{ escribir: true }}
        replace
      >
        {t('checkIn.typeCode')}
      </Link>
    </main>
  )
}
