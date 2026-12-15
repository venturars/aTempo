import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { buttonClassName } from 'atempo-ui'
import type { TextKey } from '../../lang/messages'
import { useText } from '../../lang/useText'
import { useSessionStore } from '../../session/sessionStore'
import { useFlashStore } from '../flashStore'
import { flowTopWithoutHeader } from '../flowLayout'
import { useStudentAttendancesStore } from '../history/studentAttendancesStore'
import { checkInWithCode, type CheckInProblem } from './checkInApi'
import {
  currentOrNewCheckIn,
  finishCheckIn,
  isActiveCheckIn,
  keepCheckInForLogin,
  type CheckInAttempt
} from './pendingCheckIn'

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

export function CheckInScreen({ code }: { code: string }): React.JSX.Element | null {
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  return <CheckInView key={`${sessionVersion}:${code}`} code={code} />
}

function CheckInView({ code }: { code: string }): React.JSX.Element | null {
  const t = useText()
  const navigate = useNavigate()
  const profile = useSessionStore((state) => state.profile)
  const checkInUnavailable = useSessionStore((state) => state.checkInUnavailable)
  const submitted = useRef<CheckInAttempt | null>(null)
  const redirectedCode = useRef<string | null>(null)
  const [failure, setFailure] = useState<{
    code: string
    problem: Exclude<CheckInProblem, 'signed-out'>
  } | null>(null)

  useEffect(() => {
    if (checkInUnavailable || profile === 'admin') return

    function signInFirst(attempt: CheckInAttempt): void {
      redirectedCode.current = code
      keepCheckInForLogin(attempt)
      const session = useSessionStore.getState()
      if (session.profile === 'student') session.clearSession()
      void navigate({ to: '/', replace: true })
    }

    if (profile === null) {
      if (redirectedCode.current !== code) signInFirst(currentOrNewCheckIn(code))
      return
    }
    if (submitted.current?.code === code) return
    const attempt = currentOrNewCheckIn(code)
    submitted.current = attempt
    const { email, sessionVersion } = useSessionStore.getState()
    if (attempt.submittedBy !== undefined && attempt.submittedBy !== email) {
      // La salida de la ruta descarta el intento cuando termina la navegación.
      void navigate({ to: '/student/dashboard', replace: true })
      return
    }
    void checkInWithCode(attempt).then((outcome) => {
      if (
        'discarded' in outcome ||
        !isActiveCheckIn(attempt) ||
        sessionVersion !== useSessionStore.getState().sessionVersion
      )
        return
      if ('problem' in outcome) {
        if (outcome.problem === 'signed-out') signInFirst(attempt)
        else {
          finishCheckIn(attempt)
          setFailure({ code, problem: outcome.problem })
        }
        return
      }
      finishCheckIn(attempt)
      if (outcome.result.registered) {
        useStudentAttendancesStore.getState().prepareConfirmation(outcome.result.sessionId)
        void navigate({ to: '/student/registered', replace: true })
        return
      }
      useFlashStore.getState().showFlash(outcome.result.message)
      void navigate({ to: '/student/dashboard', replace: true })
    })
  }, [checkInUnavailable, code, navigate, profile])

  const problem = failure?.code === code ? failure.problem : null
  const visibleProblem = checkInUnavailable ? 'unavailable' : problem
  if (visibleProblem === null) return null

  return (
    <main
      className={`page-enter flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center ${flowTopWithoutHeader}`}
    >
      <h1 className="text-2xl font-semibold tracking-tight">
        {t(problemText[visibleProblem].title)}
      </h1>
      <p className="max-w-xs text-base text-base-content/60">
        {t(problemText[visibleProblem].body)}
      </p>
      <Link
        className={buttonClassName({ tone: 'primary', size: 'lg' }, 'mt-5 w-full max-w-xs')}
        to="/student/scan"
        search={{ escribir: true }}
        replace
      >
        {t('checkIn.typeCode')}
      </Link>
    </main>
  )
}
