import { useEffect, useMemo, useState } from 'react'
import { Alert, Button, ButtonGroup } from 'atempo-ui'
import { useText } from '../lang/useText'
import { useSessionStore } from '../session/sessionStore'
import { usePanelStore } from './panelStore'
import { compareByName, rosterNames, sessionDateLabel } from './roster'
import {
  buildTrendInput,
  detectTrends,
  hasEnoughData,
  MIN_TREND_RECORDS,
  namesByAlias,
  pseudonymizeInput,
  revealAliases,
  TrendsSignedOutError,
  type DetectTrends,
  type TrendInput,
  type Trends
} from './trends'

// El resultado se guarda con el input que lo pidió: si el input cambia, vuelve a cargar.
type Outcome = { input: TrendInput; trends: Trends | null }

const demoStudents = [...rosterNames].sort(compareByName).map((name) => ({ id: name, name }))

// Sin props, los datos de la demo. `studentKeys` es la lista que numera los alias.
export function TrendsView({
  students = demoStudents,
  studentKeys = rosterNames,
  buildInput = buildTrendInput,
  detect = detectTrends,
  onSignedOut
}: {
  students?: { id: string; name: string }[]
  studentKeys?: readonly string[]
  buildInput?: typeof buildTrendInput
  detect?: DetectTrends
  onSignedOut?: () => void
}): React.JSX.Element {
  const t = useText()
  const scope = usePanelStore((state) => state.trendsScope)
  const setScope = usePanelStore((state) => state.setTrendsScope)
  const chosen = usePanelStore((state) => state.trendsStudent)
  const setStudent = usePanelStore((state) => state.setTrendsStudent)
  const sessionMarks = usePanelStore((state) => state.sessionMarks)
  const student = students.find(({ id }) => id === chosen)?.id ?? students[0]?.id ?? ''
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [attempt, setAttempt] = useState(0)

  // `attempt` crea un input nuevo para reintentar con los mismos datos.
  const input = useMemo(
    () => ({
      ...buildInput(scope === 'class' ? { scope } : { scope, student }, sessionMarks),
      attempt
    }),
    [buildInput, scope, student, sessionMarks, attempt]
  )
  const isInsufficient = !hasEnoughData(input)

  useEffect(() => {
    if (isInsufficient) return
    let current = true
    // A la IA solo viajan alias; los nombres vuelven aquí, tras la respuesta.
    const { input: aliasedInput, aliasMap } = pseudonymizeInput(input, studentKeys)
    const sentSession = useSessionStore.getState().sessionVersion
    detect(aliasedInput).then(
      (trends) =>
        current &&
        setOutcome({ input, trends: revealAliases(trends, namesByAlias(aliasMap, students)) }),
      (error: unknown) => {
        // Main avisa del 401 a una sola petición: vale aunque otra más nueva la haya sustituido.
        const sameSession = useSessionStore.getState().sessionVersion === sentSession
        if (error instanceof TrendsSignedOutError && onSignedOut && sameSession) {
          onSignedOut()
          return
        }
        if (current) setOutcome({ input, trends: null })
      }
    )
    return () => {
      current = false
    }
  }, [detect, input, isInsufficient, students, studentKeys, onSignedOut])

  const answered = outcome?.input === input ? outcome : null
  const trends = answered?.trends ?? null
  const state = isInsufficient
    ? 'insufficient'
    : answered === null
      ? 'loading'
      : trends
        ? 'ready'
        : 'error'

  return (
    <section aria-labelledby="trends-title" className="card bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <h2 id="trends-title" className="text-lg font-medium">
          {t('trends.title')}
        </h2>
        <div className="flex flex-wrap items-center gap-4">
          <ButtonGroup role="group" aria-label={t('trends.scope.label')}>
            {(['class', 'student'] as const).map((option) => (
              <Button
                key={option}
                size="sm"
                active={scope === option}
                type="button"
                aria-pressed={scope === option}
                onClick={() => setScope(option)}
              >
                {t(`trends.scope.${option}`)}
              </Button>
            ))}
          </ButtonGroup>
          {scope === 'student' ? (
            <label className="flex items-center gap-2 text-sm">
              <span>{t('trends.student')}</span>
              <select
                className="select select-sm"
                value={student}
                onChange={(event) => setStudent(event.target.value)}
              >
                {students.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
        {state === 'loading' ? (
          <p role="status" className="text-sm text-base-content/60">
            {t('trends.loading')}
          </p>
        ) : null}
        {state === 'insufficient' ? (
          <p role="status" className="text-sm text-base-content/60">
            {t(scope === 'class' ? 'trends.insufficientClass' : 'trends.insufficient', {
              min: MIN_TREND_RECORDS
            })}
          </p>
        ) : null}
        {state === 'error' ? (
          <Alert variant="soft" tone="error" role="alert">
            <span>{t('trends.error')}</span>
            <Button size="sm" type="button" onClick={() => setAttempt(attempt + 1)}>
              {t('trends.retry')}
            </Button>
          </Alert>
        ) : null}
        {state === 'ready' && trends ? (
          <>
            <p className="text-sm text-base-content/60">
              {t('trends.period', {
                from: sessionDateLabel(trends.period.from),
                to: sessionDateLabel(trends.period.to)
              })}
            </p>
            {trends.patterns.length === 0 ? (
              <p role="status" className="text-sm text-base-content/60">
                {t('trends.noPatterns')}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {trends.patterns.map((pattern) => (
                  <li key={pattern.title} className="rounded-box bg-base-200 px-4 py-3">
                    <h3 className="text-sm font-medium">{pattern.title}</h3>
                    <p className="text-sm text-base-content/70">{pattern.explanation}</p>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}
      </div>
    </section>
  )
}
