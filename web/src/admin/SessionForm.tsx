import { useState, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  useAdminStore,
  previewRecurringSessions,
  type ClassSession,
  type RecurringSessionResult
} from './adminStore'
import {
  useAdminDate,
  useAdminMessages,
  useAdminText,
  useWeekdayNames,
  type AdminError,
  type AdminMessage
} from './adminText'
import { FormError } from './adminUi'
import { Button } from 'atempo-ui'

export function SessionForm({
  courseId,
  session,
  onCancel,
  onSaved,
  onRecurringSaved
}: {
  courseId: string
  session?: ClassSession
  onCancel: () => void
  onSaved?: () => void
  onRecurringSaved?: (result: RecurringSessionResult) => void
}): React.JSX.Element {
  const createSession = useAdminStore((state) => state.createSession)
  const updateSession = useAdminStore((state) => state.updateSession)
  const state = useAdminStore()
  const navigate = useNavigate()
  const [weekly, setWeekly] = useState(false)
  const [endDate, setEndDate] = useState('')
  const [weekdays, setWeekdays] = useState<number[]>([])
  const [editing] = useState(() => session && { id: session.id, version: session.version })
  const [date, setDate] = useState(session?.date ?? '')
  const [startsAt, setStartsAt] = useState(session?.startsAt ?? '09:00')
  const [endsAt, setEndsAt] = useState(session?.endsAt ?? '10:00')
  const [room, setRoom] = useState(session?.room ?? '')
  const [error, setError] = useState<AdminError | ''>('')
  const [isSaving, setIsSaving] = useState(false)
  const t = useAdminText()
  const messages = useAdminMessages()
  const formatDate = useAdminDate()
  const weekdayName = useWeekdayNames()
  const [notice, setNotice] = useState<AdminMessage[]>([])
  const recurrenceInput = { courseId, startDate: date, endDate, weekdays, startsAt, endsAt, room }
  const preview = weekly ? previewRecurringSessions(state, recurrenceInput) : null

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (isSaving) return
    setError('')
    setNotice([])
    setIsSaving(true)
    try {
      if (weekly && !editing) {
        const result = await state.createRecurringSessions(recurrenceInput)
        if (!result.ok) {
          setError(result.error)
          return
        }
        if (result.value.sessions.length === 0) {
          setNotice([
            { key: 'sessionForm.nothingNew', values: { count: result.value.candidateCount } }
          ])
          return
        }
        if (onRecurringSaved) onRecurringSaved(result.value)
        else void navigate({ to: '/admin/courses/$courseId', params: { courseId } })
        return
      }
      const input = { courseId, date, startsAt, endsAt, room }
      const result = editing
        ? await updateSession(editing.id, { ...input, version: editing.version })
        : await createSession(input)
      if (!result.ok) {
        setError(result.error)
        return
      }
      if (onSaved) {
        onSaved()
        return
      }
      void navigate({
        to: '/admin/sessions/$sessionId',
        params: { sessionId: result.value.id }
      })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <form
      noValidate
      className="flex max-w-lg flex-col gap-5"
      onSubmit={(event) => void onSubmit(event)}
      onChange={() => {
        setError('')
        setNotice([])
      }}
      aria-label={session ? t('sessionForm.edit') : t('sessionForm.schedule')}
    >
      <h2 className="text-lg font-semibold">
        {session ? t('sessionForm.edit') : t('sessionForm.new')}
      </h2>
      {!session ? (
        <fieldset className="flex flex-wrap gap-4" disabled={isSaving}>
          <legend className="mb-2 font-medium">{t('sessionForm.repetition')}</legend>
          {[false, true].map((value) => (
            <label className="flex min-h-11 items-center gap-2" key={String(value)}>
              <input
                className="radio"
                type="radio"
                name="session-repetition"
                checked={weekly === value}
                onChange={() => setWeekly(value)}
              />
              {value ? t('sessionForm.weekly') : t('sessionForm.once')}
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className="field">
        <label htmlFor="session-date">
          {weekly ? t('sessionForm.startDate') : t('sessionForm.date')}
        </label>
        <input
          autoFocus
          id="session-date"
          className="input w-full"
          type="date"
          disabled={isSaving}
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </div>
      {weekly ? (
        <>
          <div className="field">
            <label htmlFor="session-end-date">{t('sessionForm.endDate')}</label>
            <input
              id="session-end-date"
              className="input w-full"
              type="date"
              disabled={isSaving}
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </div>
          <fieldset disabled={isSaving}>
            <legend className="mb-2 font-medium">{t('sessionForm.weekdays')}</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                <label className="flex min-h-11 items-center gap-2" key={day}>
                  <input
                    className="checkbox"
                    type="checkbox"
                    checked={weekdays.includes(day)}
                    onChange={(event) =>
                      setWeekdays((current) =>
                        event.target.checked
                          ? [...current, day]
                          : current.filter((value) => value !== day)
                      )
                    }
                  />
                  {weekdayName(day)}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      ) : null}
      <div className="grid grid-cols-2 gap-4">
        <div className="field">
          <label htmlFor="session-start">{t('sessionForm.startsAt')}</label>
          <input
            id="session-start"
            className="input w-full"
            type="time"
            disabled={isSaving}
            value={startsAt}
            onChange={(event) => setStartsAt(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="session-end">{t('sessionForm.endsAt')}</label>
          <input
            id="session-end"
            className="input w-full"
            type="time"
            disabled={isSaving}
            value={endsAt}
            onChange={(event) => setEndsAt(event.target.value)}
          />
        </div>
      </div>
      <div className="field">
        <label htmlFor="session-room">{t('sessionForm.room')}</label>
        <input
          id="session-room"
          className="input w-full"
          disabled={isSaving}
          value={room}
          onChange={(event) => setRoom(event.target.value)}
        />
      </div>
      {preview?.ok ? (
        <section
          className="flex flex-col gap-2"
          aria-label={t('sessionForm.preview')}
          aria-live="polite"
        >
          <h3 className="font-semibold">{t('sessionForm.preview')}</h3>
          <p>
            {[
              t('sessionForm.matches', { count: preview.value.candidateCount }),
              t('sessionForm.toCreate', { count: preview.value.newDates.length }),
              t('sessionForm.existing', { count: preview.value.skippedCount })
            ].join(' · ')}
            .
          </p>
          <p>
            {t('sessionForm.range', {
              from: formatDate(preview.value.dates[0]),
              to: formatDate(preview.value.dates[preview.value.dates.length - 1])
            })}
          </p>
          <details>
            <summary className="cursor-pointer">{t('sessionForm.seeDates')}</summary>
            <ul className="mt-2 flex max-h-48 flex-col gap-1 overflow-y-auto">
              {preview.value.dates.map((value) => (
                <li key={value}>
                  {preview.value.newDates.includes(value)
                    ? formatDate(value)
                    : t('sessionForm.alreadyExists', { date: formatDate(value) })}
                </li>
              ))}
            </ul>
          </details>
        </section>
      ) : null}
      <FormError message={error} />
      {notice.length > 0 ? <p role="status">{messages(notice)}</p> : null}
      <div className="flex flex-wrap gap-3">
        <Button tone="primary" type="submit" disabled={isSaving}>
          {isSaving
            ? t('common.saving')
            : session
              ? t('common.saveChanges')
              : weekly
                ? t('sessionForm.saveAll')
                : t('sessionForm.saveOne')}
        </Button>
        <Button variant="ghost" type="button" onClick={onCancel} disabled={isSaving}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  )
}
