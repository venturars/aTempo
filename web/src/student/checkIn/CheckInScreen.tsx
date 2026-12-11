import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import type { TextKey } from '../../lang/messages'
import { useText } from '../../lang/useText'
import { getSessionGeneration, useSessionStore } from '../../session/sessionStore'
import { useFlashStore } from '../flashStore'
import { flowTopWithoutHeader } from '../flowLayout'
import { checkInWithCode, type CheckInProblem } from './checkInApi'
import { checkInScanTime, rememberCheckIn } from './pendingCheckIn'

// Aquí llega el alumno al escanear el QR de clase con la cámara del móvil:
// /student/check-in?code=ATEMPO-CLASE-1109-123456
// Con la sesión abierta, manda el código al servidor, que registra la llegada.
// Sin sesión, guarda el código y lleva a entrar; al terminar vuelve aquí con él.
// Qué se enseña si no se ha podido registrar.
const problemText: Record<Exclude<CheckInProblem, 'signed-out'>, { title: TextKey; body: TextKey }> =
  {
    expired: { title: 'checkIn.expired.title', body: 'checkIn.expired.body' },
    'wrong-class': { title: 'checkIn.wrongClass.title', body: 'checkIn.wrongClass.body' },
    'not-enrolled': { title: 'checkIn.notEnrolled.title', body: 'checkIn.notEnrolled.body' },
    'already-marked': { title: 'checkIn.alreadyMarked.title', body: 'checkIn.alreadyMarked.body' },
    unavailable: { title: 'checkIn.unavailable.title', body: 'checkIn.unavailable.body' }
  }

export function CheckInScreen({ code }: { code: string }): React.JSX.Element | null {
  const t = useText()
  const navigate = useNavigate()
  const profile = useSessionStore((state) => state.profile)
  const checkInUnavailable = useSessionStore((state) => state.checkInUnavailable)
  const attempt = useRef<{
    code: string
    scannedAt: Date
    action: 'check-in' | 'sign-in'
  } | null>(null)
  const [failure, setFailure] = useState<{
    code: string
    problem: Exclude<CheckInProblem, 'signed-out'>
  } | null>(null)

  useEffect(() => {
    if (checkInUnavailable || profile === 'admin') return

    function signInFirst(scannedAt: Date): void {
      if (attempt.current?.code === code && attempt.current.action === 'sign-in') return
      attempt.current = { code, scannedAt, action: 'sign-in' }
      rememberCheckIn(code, scannedAt)
      void navigate({ to: '/', replace: true })
    }

    if (profile === null) {
      const current = attempt.current
      signInFirst(current?.code === code ? current.scannedAt : checkInScanTime(code))
      return
    }
    if (attempt.current?.code === code) return
    const pending = { code, scannedAt: checkInScanTime(code), action: 'check-in' } as const
    attempt.current = pending
    const started = getSessionGeneration()
    void checkInWithCode(code).then((outcome) => {
      if (attempt.current !== pending || started !== getSessionGeneration()) return
      if ('problem' in outcome) {
        if (outcome.problem === 'signed-out') signInFirst(pending.scannedAt)
        else setFailure({ code, problem: outcome.problem })
        return
      }
      if (outcome.result.registered) {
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
      <p className="max-w-xs text-base text-base-content/60">{t(problemText[visibleProblem].body)}</p>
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
