import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import type { TextKey } from '../../lang/messages'
import { useText } from '../../lang/useText'
import { RequireStudent } from '../../session/RequireStudent'
import { useSessionStore } from '../../session/sessionStore'
import { isScheduledSessionId } from '../classCode'
import { useStudentSchedule } from '../dashboard/studentSchedule'
import { usesStudentDemoPreview } from '../studentAccounts'
import { flowTopBelowHeader } from '../flowLayout'
import { checkInWithCode, type CheckInProblem } from '../checkIn/checkInApi'
import {
  findScannerCheckIn,
  finishCheckIn,
  hasRejectedScannerCheckIn,
  isActiveCheckIn,
  keepCheckInForLogin,
  startScannerCheckIn,
  type CheckInAttempt,
  type ScannerMode
} from '../checkIn/pendingCheckIn'
import { useStudentAttendancesStore } from '../history/studentAttendancesStore'
import { messageText, type StudentMessage } from '../studentMessage'
import { Alert, Button, buttonClassName } from 'atempo-ui'

// La pantalla tiene dos modos:
//   scan → la cámara lee el QR. Es lo principal.
//   code → el alumno escribe las 6 cifras que hay debajo del QR. Es el plan B.
// Se pasa a «code» con «Escribir el código», si la cámara no está disponible o si la lectura falla.
// Desde «code» se vuelve a «scan» con «Escanear el QR».

const maxConsecutiveReadFailures = 3

const scanProblemMessage: Record<Exclude<CheckInProblem, 'signed-out'>, TextKey> = {
  'wrong-class': 'scan.errors.wrongClass',
  expired: 'scan.errors.expired',
  'not-enrolled': 'scan.errors.notEnrolled',
  'session-changed': 'checkIn.errors.sessionChanged',
  'already-marked': 'scan.errors.alreadyMarked',
  unavailable: 'scan.errors.unavailable',
  'fresh-code-required': 'checkIn.errors.freshCode'
}

// Safari no sabe leer QR desde una página web, y sin https no hay cámara.
function browserCanScan(): boolean {
  return window.BarcodeDetector !== undefined && navigator.mediaDevices?.getUserMedia !== undefined
}

// Si la cámara falla, se dice qué ha pasado y qué puede hacer el alumno. El campo del código sigue ahí.
const browserCannotScan: TextKey = 'scan.camera.unsupported'

function cameraProblemFor(caught: unknown): TextKey {
  const name = caught instanceof DOMException ? caught.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'scan.camera.notAllowed'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'scan.camera.notFound'
  if (name === 'NotReadableError') return 'scan.camera.inUse'
  return 'scan.camera.failed'
}

// Primero se comprueba la sesión: sin ella, se va al login sin pedir la cámara.
export function ScanScreen({
  startWithCode = false,
  startFresh = false
}: {
  startWithCode?: boolean
  startFresh?: boolean
}): React.JSX.Element {
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  const demoStudent = useSessionStore((state) => state.demoStudent)
  return (
    <RequireStudent>
      <ScanView key={sessionVersion} startWithCode={startWithCode} startFresh={startFresh} demoStudent={demoStudent} />
    </RequireStudent>
  )
}

function ScanView({
  startWithCode,
  demoStudent,
  startFresh
}: {
  startWithCode: boolean
  demoStudent: boolean
  startFresh: boolean
}): React.JSX.Element {
  const t = useText()
  const navigate = useNavigate()
  const videoRef = useRef<HTMLVideoElement>(null)
  const freshCodeRequested = useRef(startFresh)
  const streamRef = useRef<MediaStream | null>(null)
  const scanIdRef = useRef(0)
  const [rejected] = useState(hasRejectedScannerCheckIn)
  const [resumedAttempt] = useState(() => {
    const { email, sessionVersion } = useSessionStore.getState()
    return startFresh ? null : findScannerCheckIn(email, sessionVersion)
  })
  const [canScan] = useState(() => demoStudent && browserCanScan())
  const [mode, setMode] = useState<ScannerMode>(
    demoStudent
      ? (resumedAttempt?.scannerMode ?? (rejected || startWithCode || !canScan ? 'code' : 'scan'))
      : 'code'
  )
  const [typedCode, setTypedCode] = useState(
    resumedAttempt?.scannerMode === 'code' ? resumedAttempt.code : ''
  )
  const [cameraProblem, setCameraProblem] = useState<TextKey | null>(
    canScan || !demoStudent ? null : browserCannotScan
  )
  const [codeError, setCodeError] = useState<StudentMessage | null>(
    rejected ? { key: 'checkIn.errors.sessionChanged' } : null
  )
  // Una lectura cada vez: mientras el servidor responde no se manda otra.
  const [sending, setSending] = useState(resumedAttempt !== null)
  const sendingRef = useRef(false)
  // El campo se enfoca solo cuando el alumno lo pide, para no abrir el teclado sin querer.
  const [focusCode, setFocusCode] = useState(startWithCode)
  const [selectedSession, setSelectedSession] = useState('')
  const demo = usesStudentDemoPreview()
  const { schedule } = useStudentSchedule()
  const legacyDemo = demo || (schedule.kind === 'ready' && !schedule.requiresSelection)
  const selectedIsOpen = schedule.kind === 'ready' &&
    schedule.openSessions.some((session) => session.session_id === selectedSession)

  const stopCamera = useCallback((): void => {
    scanIdRef.current += 1
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
  }, [])

  // El servidor registra la llegada (POST /check-ins); aquí solo se enseña lo que ha pasado.
  const sendAttempt = useCallback(
    (attempt: CheckInAttempt, explicitRetry = false): void => {
      if (sendingRef.current || !isActiveCheckIn(attempt)) return
      sendingRef.current = true
      const { sessionVersion } = useSessionStore.getState()
      function showFailure(message: StudentMessage): void {
        sendingRef.current = false
        setSending(false)
        setCodeError(message)
        setMode('code')
      }

      void checkInWithCode(attempt, explicitRetry).then((outcome) => {
        if (
          'discarded' in outcome ||
          !isActiveCheckIn(attempt) ||
          sessionVersion !== useSessionStore.getState().sessionVersion
        )
          return
        if ('problem' in outcome) {
          if (outcome.problem === 'signed-out') {
            keepCheckInForLogin(attempt)
            useSessionStore.getState().clearSession()
            void navigate({ to: '/', replace: true })
            return
          }
          if (outcome.problem === 'fresh-code-required') {
            freshCodeRequested.current = true
            setTypedCode('')
          }
          if (outcome.problem !== 'unavailable' && outcome.problem !== 'fresh-code-required')
            finishCheckIn(attempt)
          showFailure({ key: scanProblemMessage[outcome.problem] })
        } else {
          finishCheckIn(attempt)
          if (outcome.result.registered) {
            stopCamera()
            const { sessionId } = outcome.result
            const scheduled = isScheduledSessionId(sessionId)
            if (sessionId !== null && !scheduled) {
              useStudentAttendancesStore.getState().prepareLegacyConfirmation(sessionId)
            }
            void navigate({
              to: '/student/registered',
              search: { session_id: scheduled ? sessionId : undefined }
            })
          } else {
            showFailure(outcome.result.message)
          }
        }
      })
    },
    [navigate, stopCamera]
  )

  useEffect(() => {
    if (resumedAttempt !== null) sendAttempt(resumedAttempt)
  }, [resumedAttempt, sendAttempt])

  // La cámara solo lee en modo «scan» y se apaga mientras el servidor responde.
  useEffect(() => {
    if (mode !== 'scan' || sending) return
    const scanId = scanIdRef.current
    const isCancelled = (): boolean => scanIdRef.current !== scanId

    async function watch(detector: BarcodeDetector, consecutiveFailures = 0): Promise<void> {
      const video = videoRef.current
      if (isCancelled() || video === null) return
      if (video.readyState >= 2) {
        let value: string | undefined
        try {
          const codes = await detector.detect(video)
          consecutiveFailures = 0
          value = codes[0]?.rawValue
        } catch {
          consecutiveFailures += 1
        }
        if (isCancelled() || videoRef.current !== video) return
        if (consecutiveFailures >= maxConsecutiveReadFailures) {
          stopCamera()
          setCameraProblem('scan.camera.readerFailed')
          setMode('code')
          return
        }
        if (value) {
          stopCamera()
          if (!sendingRef.current) {
            setSending(true)
            const fresh = freshCodeRequested.current
            freshCodeRequested.current = false
            sendAttempt(
              startScannerCheckIn(value, 'scan', useSessionStore.getState().email, undefined, fresh),
              true
            )
          }
          return
        }
      }
      requestAnimationFrame(() => void watch(detector, consecutiveFailures))
    }

    async function startCamera(): Promise<void> {
      if (window.BarcodeDetector === undefined) return
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' }
        })
        // El alumno pudo salir mientras llegaba la cámara, incluso al remontar en desarrollo.
        if (isCancelled()) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play()
        }
        if (isCancelled()) return
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] })
        void watch(detector)
      } catch (caught) {
        if (isCancelled()) return
        stopCamera()
        setCameraProblem(cameraProblemFor(caught))
        setMode('code')
      }
    }

    void startCamera()
    return stopCamera
  }, [mode, sendAttempt, sending, stopCamera])

  function onSubmitCode(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (sending || sendingRef.current || typedCode.trim() === '' || (!legacyDemo && !selectedIsOpen)) return
    setSending(true)
    const fresh = freshCodeRequested.current
    freshCodeRequested.current = false
    sendAttempt(
      startScannerCheckIn(
        typedCode,
        'code',
        useSessionStore.getState().email,
        legacyDemo ? undefined : selectedSession,
        fresh
      ),
      true
    )
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-16 items-center px-4 sm:px-8">
        <Link
          className={buttonClassName({ variant: 'ghost', shape: 'circle' })}
          to="/student/dashboard"
          aria-label={t('common.close')}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </Link>
      </header>
      <main
        key={mode}
        className={`page-enter flex flex-1 flex-col items-center justify-center gap-6 px-6 pb-16 text-center ${flowTopBelowHeader}`}
      >
        {mode === 'scan' ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{t('scan.scanTitle')}</h1>
            <div className="panel-card relative aspect-square w-full max-w-xs overflow-hidden rounded-box sm:aspect-[4/3] sm:max-w-md">
              <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
              <ScanFrame />
            </div>
            <Button
              variant="ghost"
              className="text-base font-medium text-primary"
              type="button"
              onClick={() => {
                stopCamera()
                setFocusCode(true)
                setMode('code')
              }}
            >
              {t('scan.typeCode')}
            </Button>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{t('scan.codeTitle')}</h1>
              <p className="max-w-xs text-base text-base-content/60">{t('scan.codeHint')}</p>
            </div>
            {cameraProblem !== null ? <CameraProblem text={t(cameraProblem)} /> : null}
            <form className="field w-full max-w-xs text-left" noValidate onSubmit={onSubmitCode}>
              {!legacyDemo ? (
                <>
                  <label htmlFor="manual-class">{t('scan.chooseClass')}</label>
                  <select id="manual-class" className="select w-full" value={selectedSession} onChange={(event) => setSelectedSession(event.target.value)} disabled={schedule.kind !== 'ready'}>
                    <option value="">{t('scan.chooseClassPlaceholder')}</option>
                    {schedule.kind === 'ready' ? schedule.openSessions.map((session) => (
                      <option key={session.session_id} value={session.session_id}>
                        {session.course_name} — {session.date} {session.starts_at}
                      </option>
                    )) : null}
                  </select>
                  {schedule.kind === 'error' ? <p role="alert">{t('scan.classesUnavailable')}</p> : null}
                  {schedule.kind === 'ready' && schedule.openSessions.length === 0 ? (
                    <p role="status">{t('scan.noOpenClasses')}</p>
                  ) : null}
                </>
              ) : null}
              <label className="sr-only" htmlFor="codigo-clase">
                {t('scan.codeLabel')}
              </label>
              <div className="field-row">
                <input
                  id="codigo-clase"
                  className={`input w-full text-center text-lg tabular-nums tracking-[0.3em] ${codeError !== null ? 'input-error' : ''}`}
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="off"
                  autoFocus={focusCode}
                  value={typedCode}
                  aria-invalid={codeError !== null}
                  onChange={(event) => {
                    setTypedCode(event.target.value)
                    setCodeError(null)
                  }}
                />
                <Button tone="primary" type="submit" disabled={sending || (!legacyDemo && !selectedIsOpen)}>
                  {t('scan.register')}
                </Button>
              </div>
              {codeError !== null ? (
                <p className="text-sm text-error" role="alert">
                  {messageText(codeError)}
                </p>
              ) : null}
            </form>
            {canScan ? (
              <Button
                variant="ghost"
                className="text-base font-medium text-primary"
                type="button"
                onClick={() => {
                  setCodeError(null)
                  setCameraProblem(null)
                  setMode('scan')
                }}
              >
                {t('scan.scanAgain')}
              </Button>
            ) : null}
          </>
        )}
      </main>
    </div>
  )
}

// Aviso de la cámara: dice qué ha pasado. Con estilo suave de aviso, no de error del alumno.
function CameraProblem({ text }: { text: string }): React.JSX.Element {
  return (
    <Alert variant="soft" tone="warning" className="w-full max-w-xs text-left" role="alert">
      <svg
        className="size-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 3l18 18" />
        <path d="M9.5 5H15l2 2h2a2 2 0 0 1 2 2v8.5M18.5 19H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h2" />
        <path d="M9.9 10.1a3.5 3.5 0 0 0 4.9 4.9" />
      </svg>
      <span className="text-sm">{text}</span>
    </Alert>
  )
}

function ScanFrame(): React.JSX.Element {
  return (
    <svg
      className="pointer-events-none absolute inset-0 m-auto h-56 w-56 text-primary"
      viewBox="0 0 264 264"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2 56V30A28 28 0 0 1 30 2h26" />
      <path d="M208 2h26a28 28 0 0 1 28 28v26" />
      <path d="M262 208v26a28 28 0 0 1-28 28h-26" />
      <path d="M56 262H30a28 28 0 0 1-28-28v-26" />
    </svg>
  )
}
