import { FormEvent, useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { formatTime } from '../../lang/format'
import type { TextKey } from '../../lang/messages'
import { useText } from '../../lang/useText'
import { useSessionStore } from '../../session/sessionStore'
import { newCreationKey } from '../../shared/newCreationKey'
import { StudentLayout } from '../StudentLayout'
import { useFlashStore } from '../flashStore'
import { noticeHours, todayClass } from '../studentExample'
import { dateKey, minutesOfDay } from '../studentDate'
import { DayField } from './DayField'
import { TimeField } from './TimeField'
import { maxReasonLength, type NoticeKind, type NoticeSubmission } from './studentNotices'
import { useStudentNoticesStore, type SubmitNoticeOutcome } from './studentNoticesStore'
import { Alert, Button, Spinner } from 'atempo-ui'

const kinds: { id: NoticeKind; labelKey: TextKey; icon: React.JSX.Element }[] = [
  {
    id: 'late',
    labelKey: 'notice.kind.late',
    icon: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    )
  },
  {
    id: 'absence',
    labelKey: 'notice.kind.absent',
    icon: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M7 2v6m10-6v6M3 11h18M10 14l4 4m0-4l-4 4" />
      </svg>
    )
  }
]

const arrivalErrors: TextKey[] = [
  'notice.errors.arrivalMissing',
  'notice.errors.beforeStart',
  'notice.errors.afterEnd'
]

const sendErrors: Record<Exclude<SubmitNoticeOutcome, 'saved' | 'discarded'>, TextKey> = {
  'not-enrolled': 'scan.errors.notEnrolled',
  'date-past': 'notice.errors.datePast',
  error: 'notice.errors.sendFailed'
}

// El mismo horario que aplica el servidor.
function findFormError(kind: NoticeKind, day: Date, arrival: string, demoStudent: boolean): TextKey | '' {
  if (demoStudent && !todayClass.weekdays.includes(day.getDay())) return 'notice.errors.noClassThatDay'
  if (kind === 'absence') return ''
  if (arrival === '') return 'notice.errors.arrivalMissing'
  if (demoStudent && minutesOfDay(arrival) <= minutesOfDay(noticeHours.start)) return 'notice.errors.beforeStart'
  if (demoStudent && minutesOfDay(arrival) >= minutesOfDay(noticeHours.end)) return 'notice.errors.afterEnd'
  return ''
}

// Reenviar los mismos datos usa el mismo identificador, y el servidor guarda un solo aviso.
function useNoticeId(): (fields: Omit<NoticeSubmission, 'id'>) => string {
  const lastAttempt = useRef<{ fields: string; id: string } | null>(null)
  return (fields) => {
    const sentFields = JSON.stringify(fields)
    if (lastAttempt.current?.fields !== sentFields) {
      lastAttempt.current = { fields: sentFields, id: newCreationKey() }
    }
    return lastAttempt.current.id
  }
}

function useIsMounted(): React.RefObject<boolean> {
  const isMounted = useRef(true)
  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])
  return isMounted
}

export function NoticeScreen(): React.JSX.Element {
  const demoStudent = useSessionStore((state) => state.demoStudent)
  const t = useText()
  const navigate = useNavigate()
  const showFlash = useFlashStore((state) => state.showFlash)
  const submitNotice = useStudentNoticesStore((state) => state.submitNotice)
  const noticeIdFor = useNoticeId()
  const isMounted = useIsMounted()
  const [kind, setKind] = useState<NoticeKind>('late')
  const [day, setDay] = useState(() => new Date())
  const [arrival, setArrival] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<TextKey | ''>('')
  const [isSending, setIsSending] = useState(false)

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
    const formError = findFormError(kind, day, arrival, demoStudent)
    setError(formError)
    if (formError !== '') return

    const fields = {
      kind,
      date: dateKey(day),
      arrivalTime: kind === 'late' ? arrival : null,
      reason: reason.trim() || null
    }
    setIsSending(true)
    const outcome = await submitNotice({ id: noticeIdFor(fields), ...fields })
    setIsSending(false)
    if (outcome === 'discarded') return
    if (outcome !== 'saved') {
      setError(sendErrors[outcome])
      return
    }
    showFlash({ key: 'notice.sent' })
    if (isMounted.current) void navigate({ to: '/student/dashboard' })
  }

  const errorText = error === '' ? '' : t(error, { time: formatTime(noticeHours.start) })
  const isArrivalError = error !== '' && arrivalErrors.includes(error)

  return (
    <StudentLayout>
      <div className="mx-auto flex w-full max-w-md flex-col gap-5">
        <h1 className="text-2xl font-semibold tracking-tight">{t('notice.title')}</h1>
        <form className="flex flex-col gap-6" noValidate onSubmit={(event) => void onSubmit(event)}>
          <div className="segment" role="group" aria-label={t('notice.kindGroup')}>
            {kinds.map((option) => (
              <Button
                key={option.id}
                type="button"
                aria-pressed={kind === option.id}
                onClick={() => chooseKind(option.id)}
              >
                {option.icon}
                {t(option.labelKey)}
              </Button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="dia">{t('notice.day')}</label>
            <DayField id="dia" day={day} onChange={chooseDay} />
          </div>
          {kind === 'late' ? (
            <ArrivalField
              arrival={arrival}
              error={isArrivalError ? errorText : ''}
              onChange={chooseArrival}
              demoStudent={demoStudent}
            />
          ) : null}
          <div className="field">
            <label htmlFor="motivo">
              {t('notice.reason')} <span className="field-optional">{t('notice.optional')}</span>
            </label>
            <textarea
              id="motivo"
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
          <Button tone="primary" className="mt-2 w-full" type="submit" disabled={isSending}>
            {isSending ? <Spinner className="motion-reduce:animate-none" /> : null}
            {t('notice.send')}
          </Button>
        </form>
      </div>
    </StudentLayout>
  )
}

// Si la hora está a medias, el campo da un valor vacío y el aviso pide la hora.
function ArrivalField({
  arrival,
  error,
  onChange,
  demoStudent
}: {
  arrival: string
  error: string
  onChange: (arrival: string) => void
  demoStudent: boolean
}): React.JSX.Element {
  const t = useText()
  return (
    <div className="field">
      <label htmlFor="hora-llegada">{t('notice.arrival')}</label>
      <TimeField
        id="hora-llegada"
        value={arrival}
        invalid={error !== ''}
        onChange={onChange}
        initialHour={demoStudent ? undefined : '00'}
      />
      {error !== '' ? (
        <p className="text-sm text-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
