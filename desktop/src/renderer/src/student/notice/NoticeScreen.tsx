import { FormEvent, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { DayPicker } from 'react-day-picker'
import { Alert, Button, buttonClassName, Spinner, textLinkClassName } from 'atempo-ui'
import 'react-day-picker/style.css'
import { localDay } from '../../api/isoTime'
import { calendarLocale, formatTime } from '../../lang/format'
import type { TextKey } from '../../lang/messages'
import { useText } from '../../lang/useText'
import { useSessionStore } from '../../session/sessionStore'
import { classDayLabel } from '../classDate'
import { NoStudentSession } from '../NoStudentSession'
import { useCurrentStudent } from '../studentAccounts'
import { noticeHours } from '../studentExample'
import {
  submitStudentNotice,
  type NoticeKind,
  type NoticeSubmission,
  type SubmitNoticeResult
} from './studentNoticeApi'

const maxReasonLength = 500

const kinds: { id: NoticeKind; labelKey: TextKey }[] = [
  { id: 'late', labelKey: 'student.notice.kind.late' },
  { id: 'absence', labelKey: 'student.notice.kind.absence' }
]

const arrivalErrors: TextKey[] = [
  'student.notice.errors.arrivalMissing',
  'student.notice.errors.beforeStart',
  'student.notice.errors.afterEnd'
]

const sendErrors: Record<Exclude<SubmitNoticeResult, 'saved' | 'signed-out'>, TextKey> = {
  'not-enrolled': 'student.notice.errors.notEnrolled',
  'date-past': 'student.notice.errors.datePast',
  error: 'student.notice.errors.sendFailed'
}

// Los días y el horario son los de la clase de demo; los de un curso real los valida el servidor.
// Las horas «HH:MM» se comparan como texto.
function findFormError(
  kind: NoticeKind,
  day: Date,
  arrival: string,
  isDemoAccount: boolean
): TextKey | '' {
  const weekday = day.getDay()
  if (isDemoAccount && (weekday === 0 || weekday === 6)) {
    return 'student.notice.errors.noClassThatDay'
  }
  if (kind === 'absence') return ''
  if (arrival === '') return 'student.notice.errors.arrivalMissing'
  if (!isDemoAccount) return ''
  if (arrival <= noticeHours.start) return 'student.notice.errors.beforeStart'
  if (arrival >= noticeHours.end) return 'student.notice.errors.afterEnd'
  return ''
}

// Reenviar los mismos datos usa el mismo identificador, y el servidor guarda un solo aviso.
function useNoticeId(): (fields: Omit<NoticeSubmission, 'id'>) => string {
  const lastAttempt = useRef<{ fields: string; id: string } | null>(null)
  return (fields) => {
    const sentFields = JSON.stringify(fields)
    if (lastAttempt.current?.fields !== sentFields) {
      lastAttempt.current = { fields: sentFields, id: crypto.randomUUID() }
    }
    return lastAttempt.current.id
  }
}

export function NoticeScreen(): React.JSX.Element {
  const t = useText()
  const student = useCurrentStudent()
  const routerStudentSession = useSessionStore((state) => state.routerStudentSession)
  const sessionVersion = useSessionStore((state) => state.sessionVersion)

  if (student === null && routerStudentSession === null) {
    return <NoStudentSession />
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4 md:p-8">
      <section className="flex w-full max-w-md flex-col gap-6 rounded-box bg-base-100 p-4 md:p-8">
        <Link to="/student/dashboard" className={textLinkClassName({}, 'w-fit')}>
          {t('common.back')}
        </Link>
        <h1 className="text-3xl font-semibold text-base-content">{t('student.notice.title')}</h1>
        {/* El borrador vive en el formulario: otra sesión empieza con uno vacío. */}
        <NoticeForm key={sessionVersion} />
      </section>
    </main>
  )
}

function NoticeForm(): React.JSX.Element {
  const t = useText()
  const navigate = useNavigate()
  const noticeIdFor = useNoticeId()
  // Solo la sesión de una ficha real trae nombre.
  const isDemoAccount = useSessionStore((state) => state.name === null)
  const [kind, setKind] = useState<NoticeKind>('late')
  const [day, setDay] = useState(() => new Date())
  const [arrival, setArrival] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<TextKey | ''>('')
  const [isSending, setIsSending] = useState(false)
  const [isSaved, setIsSaved] = useState(false)

  function chooseKind(next: NoticeKind): void {
    setKind(next)
    setError('')
  }

  function chooseDay(next: Date): void {
    setDay(next)
    setError('')
  }

  function chooseArrival(next: string): void {
    setArrival(next)
    setError('')
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (isSending) return
    const formError = findFormError(kind, day, arrival, isDemoAccount)
    setError(formError)
    if (formError !== '') return

    const fields = {
      kind,
      date: localDay(day),
      arrivalTime: kind === 'late' ? arrival : null,
      reason: reason.trim() || null
    }
    const sentSession = useSessionStore.getState().sessionVersion
    setIsSending(true)
    const result = await submitStudentNotice({ id: noticeIdFor(fields), ...fields })
    // La respuesta de una sesión que ya no es la actual no cambia nada.
    if (useSessionStore.getState().sessionVersion !== sentSession) return
    if (result === 'signed-out') {
      useSessionStore.getState().clearSession()
      void navigate({ to: '/', replace: true })
      return
    }
    setIsSending(false)
    if (result === 'saved') {
      setIsSaved(true)
      return
    }
    setError(sendErrors[result])
  }

  if (isSaved) {
    return (
      <div className="flex flex-col gap-4">
        <Alert as="p" variant="soft" tone="success" role="status">
          {t('student.notice.sent')}
        </Alert>
        <Link to="/student/dashboard" className={buttonClassName({ tone: 'primary' })}>
          {t('student.notice.backToDashboard')}
        </Link>
      </div>
    )
  }

  const errorText = error === '' ? '' : t(error, { time: formatTime(noticeHours.start) })
  const isArrivalError = error !== '' && arrivalErrors.includes(error)

  return (
    <form className="flex flex-col gap-6" noValidate onSubmit={(event) => void onSubmit(event)}>
      <div className="segment" role="group" aria-label={t('student.notice.kindGroup')}>
        {kinds.map((option) => (
          <Button
            key={option.id}
            type="button"
            aria-pressed={kind === option.id}
            onClick={() => chooseKind(option.id)}
          >
            {t(option.labelKey)}
          </Button>
        ))}
      </div>
      <DayField day={day} onChange={chooseDay} />
      {kind === 'late' ? (
        <div className="field">
          <label htmlFor="notice-arrival">{t('student.notice.arrival')}</label>
          <input
            id="notice-arrival"
            type="time"
            className={`input w-full ${isArrivalError ? 'input-error' : ''}`}
            aria-invalid={isArrivalError}
            value={arrival}
            onChange={(event) => chooseArrival(event.target.value)}
          />
          {isArrivalError ? (
            <p className="text-sm text-error" role="alert">
              {errorText}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="notice-reason">
          {t('student.notice.reason')}{' '}
          <span className="field-optional">{t('student.notice.optional')}</span>
        </label>
        <textarea
          id="notice-reason"
          className="textarea w-full"
          rows={3}
          maxLength={maxReasonLength}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      {errorText !== '' && !isArrivalError ? (
        <Alert as="p" variant="soft" tone="error" role="alert">
          {errorText}
        </Alert>
      ) : null}
      <Button tone="primary" className="w-full" type="submit" disabled={isSending}>
        {isSending ? <Spinner className="motion-reduce:animate-none" /> : null}
        {t('student.notice.send')}
      </Button>
    </form>
  )
}

function DayField({
  day,
  onChange
}: {
  day: Date
  onChange: (day: Date) => void
}): React.JSX.Element {
  const t = useText()
  const popover = useRef<HTMLDivElement>(null)

  return (
    <div className="field">
      <label htmlFor="notice-day">{t('student.notice.day')}</label>
      <button
        id="notice-day"
        type="button"
        popoverTarget="notice-day-calendar"
        aria-haspopup="dialog"
        className="input field-button w-full"
        style={{ anchorName: '--notice-day' }}
      >
        <span className="field-button-value">{classDayLabel(localDay(day))}</span>
      </button>
      <div
        id="notice-day-calendar"
        ref={popover}
        popover="auto"
        role="dialog"
        aria-label={t('student.notice.chooseDay')}
        className="picker-panel"
        style={{
          position: 'fixed',
          positionAnchor: '--notice-day',
          inset: 'auto',
          top: 'calc(anchor(bottom) + 8px)',
          left: 'anchor(left)',
          margin: 0
        }}
      >
        <DayPicker
          className="react-day-picker"
          locale={calendarLocale()}
          mode="single"
          navLayout="around"
          selected={day}
          defaultMonth={day}
          disabled={{ before: new Date() }}
          onSelect={(next) => {
            if (!next) return
            onChange(next)
            popover.current?.hidePopover()
          }}
        />
      </div>
    </div>
  )
}
