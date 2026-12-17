import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Button, buttonClassName } from 'atempo-ui'
import type { TextKey } from '../../lang/messages'
import { useText } from '../../lang/useText'
import { useSessionStore } from '../../session/sessionStore'
import { isScheduledSessionId, type CheckInTarget } from '../classCode'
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
// /student/check-in?code=123456&session_id=<UUID>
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
  'session-changed': { title: 'checkIn.unavailable.title', body: 'checkIn.errors.sessionChanged' },
  unavailable: { title: 'checkIn.unavailable.title', body: 'checkIn.unavailable.body' },
  'fresh-code-required': { title: 'checkIn.freshCode.title', body: 'checkIn.freshCode.body' }
}

export function CheckInScreen({ code, sessionId }: CheckInTarget): React.JSX.Element | null {
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  return (
    <CheckInView
      key={JSON.stringify([sessionVersion, code, sessionId])}
      code={code}
      sessionId={sessionId}
    />
  )
}

function CheckInView({ code, sessionId }: CheckInTarget): React.JSX.Element | null {
  const t = useText()
  const navigate = useNavigate()
  const profile = useSessionStore((state) => state.profile)
  const checkInUnavailable = useSessionStore((state) => state.checkInUnavailable)
  const submitted = useRef<CheckInAttempt | null>(null)
  const redirectedCode = useRef<string | null>(null)
  const [retry, setRetry] = useState(0)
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

    const { email, sessionVersion } = useSessionStore.getState()
    if (profile === null) {
      if (redirectedCode.current !== code)
        signInFirst(currentOrNewCheckIn({ code, sessionId }, email))
      return
    }
    if (submitted.current?.code === code) return
    const attempt = currentOrNewCheckIn({ code, sessionId }, email)
    submitted.current = attempt
    void checkInWithCode(attempt, retry > 0).then((outcome) => {
      if (
        'discarded' in outcome ||
        !isActiveCheckIn(attempt) ||
        sessionVersion !== useSessionStore.getState().sessionVersion
      )
        return
      if ('problem' in outcome) {
        if (outcome.problem === 'signed-out') signInFirst(attempt)
        else {
          if (
            outcome.problem !== 'unavailable' &&
            outcome.problem !== 'session-changed' &&
            outcome.problem !== 'fresh-code-required'
          ) {
            finishCheckIn(attempt)
          }
          setFailure({ code, problem: outcome.problem })
        }
        return
      }
      finishCheckIn(attempt)
      if (outcome.result.registered) {
        const { sessionId } = outcome.result
        const scheduled = isScheduledSessionId(sessionId)
        if (sessionId !== null && !scheduled) {
          useStudentAttendancesStore.getState().prepareLegacyConfirmation(sessionId)
        }
        void navigate({
          to: '/student/registered',
          search: { session_id: scheduled ? sessionId : undefined },
          replace: true
        })
        return
      }
      useFlashStore.getState().showFlash(outcome.result.message)
      void navigate({ to: '/student/dashboard', replace: true })
    })
  }, [checkInUnavailable, code, navigate, profile, retry, sessionId])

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
      {visibleProblem === 'unavailable' && !checkInUnavailable ? (
        <Button
          type="button"
          onClick={() => {
            if (submitted.current !== null) submitted.current.submission = undefined
            submitted.current = null
            setFailure(null)
            setRetry((previous) => previous + 1)
          }}
        >
          {t('checkIn.retry')}
        </Button>
      ) : null}
      <Link
        className={buttonClassName({ tone: 'primary', size: 'lg' }, 'mt-5 w-full max-w-xs')}
        to="/student/scan"
        search={{ escribir: true, fresh: visibleProblem === 'fresh-code-required' ? true : undefined }}
        replace
      >
        {t('checkIn.typeCode')}
      </Link>
      {visibleProblem === 'session-changed' ? (
        <Link className={buttonClassName({ variant: 'ghost' })} to="/student/dashboard" replace>
          {t('registered.backHome')}
        </Link>
      ) : null}
    </main>
  )
}
