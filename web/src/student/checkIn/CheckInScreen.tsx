import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import type { TextKey } from '../../lang/messages'
import { useText } from '../../lang/useText'
import { getSessionGeneration, useSessionStore } from '../../session/sessionStore'
import { useFlashStore } from '../flashStore'
import { flowTopWithoutHeader } from '../flowLayout'
import { checkInWithCode, type CheckInProblem } from './checkInApi'
import { rememberCheckIn } from './pendingCheckIn'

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
  const checkInUnavailable = useSessionStore((state) => state.checkInUnavailable)
  // En desarrollo, React ejecuta los efectos dos veces: cada código se atiende una sola vez.
  // Si llega otro enlace a la misma pantalla, el código cambia y se atiende de nuevo.
  const handledCode = useRef<string | null>(null)
  const [failure, setFailure] = useState<{
    code: string
    problem: Exclude<CheckInProblem, 'signed-out'>
  } | null>(null)

  useEffect(() => {
    if (checkInUnavailable || handledCode.current === code) return
    const { email, profile } = useSessionStore.getState()
    if (profile === 'admin') return
    handledCode.current = code

    function signInFirst(): void {
      rememberCheckIn(code, new Date())
      void navigate({ to: '/', replace: true })
    }

    if (email === null) {
      signInFirst()
      return
    }
    const started = getSessionGeneration()
    void checkInWithCode(code).then((outcome) => {
      if (handledCode.current !== code || started !== getSessionGeneration()) return
      if ('problem' in outcome) {
        if (outcome.problem === 'signed-out') signInFirst()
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
  }, [checkInUnavailable, code, navigate])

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
