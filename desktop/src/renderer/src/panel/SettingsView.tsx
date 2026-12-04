import { useEffect, useId, useState } from 'react'
import { Alert, Button, ButtonGroup, ButtonGroupItem } from 'atempo-ui'
import { useSettingsStore } from './settingsStore'
import { rosterNames, todayEntry } from './roster'
import { saveTheme } from '../theme'
import { LanguagePicker } from '../lang/LanguagePicker'
import { useText } from '../lang/useText'

function Bell(): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM9 21h6" />
    </svg>
  )
}

function Toggle({
  label,
  description,
  checked,
  onChange
}: {
  label: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  const id = useId()
  return (
    <label className="flex cursor-pointer items-center justify-between gap-5 border-t border-base-content/4 py-3 first:border-t-0">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span id={id} className="mt-0.5 block text-sm leading-snug text-base-content/60">
          {description}
        </span>
      </span>
      <input
        aria-label={label}
        aria-describedby={id}
        type="checkbox"
        className="toggle toggle-sm toggle-primary shrink-0"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  )
}

export function SettingsView(): React.JSX.Element {
  const t = useText()
  const preferences = useSettingsStore()
  const [theme, setTheme] = useState(
    () => document.documentElement.dataset.theme ?? 'atempo-oscuro'
  )
  const [notice, setNotice] = useState(0)
  const [paused, setPaused] = useState(false)
  const missing = rosterNames.filter((_, index) => todayEntry[index] === '—')
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    saveTheme(theme)
  }, [theme])
  useEffect(() => {
    if (!notice || paused) return
    const timer = window.setTimeout(() => setNotice(0), 8000)
    return () => window.clearTimeout(timer)
  }, [notice, paused])
  const notifications = [
    {
      key: 'arrival',
      label: t('settings.notifications.arrival.label'),
      description: t('settings.notifications.arrival.description')
    },
    {
      key: 'beforeStart',
      label: t('settings.notifications.beforeStart.label'),
      description: t('settings.notifications.beforeStart.description')
    },
    {
      key: 'beforeLate',
      label: t('settings.notifications.beforeLate.label'),
      description: t('settings.notifications.beforeLate.description')
    },
    {
      key: 'lateSummary',
      label: t('settings.notifications.lateSummary.label'),
      description: t('settings.notifications.lateSummary.description')
    },
    {
      key: 'beforeEnd',
      label: t('settings.notifications.beforeEnd.label'),
      description: t('settings.notifications.beforeEnd.description')
    }
  ] as const
  return (
    <div className="flex flex-col gap-5">
      <section className="card bg-base-100 shadow-sm" aria-labelledby="session-settings">
        <div className="card-body gap-3">
          <h2 id="session-settings" className="text-lg font-medium">
            {t('settings.attendance.title')}
          </h2>
          <div>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <label htmlFor="late-minutes" className="text-sm font-medium">
                {t('settings.attendance.lateMargin')}
              </label>
              <ButtonGroup>
                <Button
                  type="button"
                  size="sm"
                  shape="square"
                  aria-label={t('settings.attendance.decreaseMargin')}
                  disabled
                  onClick={() => preferences.update({ lateMinutes: preferences.lateMinutes - 1 })}
                >
                  −
                </Button>
                <ButtonGroupItem as="label" className="input input-sm minute-stepper">
                  <input
                    id="late-minutes"
                    aria-describedby="late-help"
                    disabled
                    type="number"
                    min="0"
                    max="60"
                    step="1"
                    className="prototype-minutes text-center text-sm font-medium tabular-nums"
                    value={preferences.lateMinutes}
                    onChange={(event) => {
                      const value = event.target.valueAsNumber
                      if (Number.isInteger(value) && value >= 0 && value <= 60)
                        preferences.update({ lateMinutes: value })
                    }}
                  />
                  <span className="text-sm text-base-content/60">
                    {t('settings.attendance.minutes')}
                  </span>
                </ButtonGroupItem>
                <Button
                  type="button"
                  size="sm"
                  shape="square"
                  aria-label={t('settings.attendance.increaseMargin')}
                  disabled
                  onClick={() => preferences.update({ lateMinutes: preferences.lateMinutes + 1 })}
                >
                  +
                </Button>
              </ButtonGroup>
            </div>
            <p id="late-help" className="mt-2 text-sm text-base-content/60">
              {t('settings.attendance.lateHelp')}
            </p>
          </div>
        </div>
      </section>
      <section className="card bg-base-100 shadow-sm" aria-labelledby="notification-settings">
        <div className="card-body gap-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="notification-settings" className="text-lg font-medium">
              {t('settings.notifications.title')}
            </h2>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setPaused(false)
                setNotice((value) => value + 1)
              }}
            >
              <Bell />
              {t('settings.notifications.test')}
            </Button>
          </div>
          <div>
            {notifications.map((item) => (
              <Toggle
                key={item.key}
                label={item.label}
                description={item.description}
                checked={preferences[item.key]}
                onChange={(checked) => preferences.update({ [item.key]: checked })}
              />
            ))}
          </div>
        </div>
      </section>
      <section className="card bg-base-100 shadow-sm" aria-labelledby="theme-settings">
        <div className="card-body gap-3">
          <h2 id="theme-settings" className="text-lg font-medium">
            {t('settings.theme.title')}
          </h2>
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm font-medium">{t('settings.theme.appearance')}</span>
            <ButtonGroup>
              {[
                { value: 'atempo-oscuro', label: t('settings.theme.dark') },
                { value: 'atempo-claro', label: t('settings.theme.light') }
              ].map((option) => (
                <Button
                  type="button"
                  key={option.value}
                  aria-pressed={theme === option.value}
                  size="sm"
                  tone={theme === option.value ? 'primary' : undefined}
                  className="min-w-24"
                  onClick={() => setTheme(option.value)}
                >
                  {option.label}
                </Button>
              ))}
            </ButtonGroup>
          </div>
        </div>
      </section>
      <section className="card bg-base-100 shadow-sm" aria-labelledby="language-settings">
        <div className="card-body gap-3">
          <h2 id="language-settings" className="text-lg font-medium">
            {t('settings.language.title')}
          </h2>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <span className="text-sm font-medium">{t('settings.language.label')}</span>
            <LanguagePicker />
          </div>
        </div>
      </section>
      <div role="status" aria-live="polite" className="toast toast-end toast-bottom z-50">
        {notice > 0 ? (
          <Alert
            key={notice}
            className="w-[min(380px,calc(100vw-32px))] bg-base-100 p-4 text-base-content shadow-sm"
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocusCapture={() => setPaused(true)}
            onBlurCapture={() => setPaused(false)}
          >
            <Bell />
            <div>
              <p className="text-sm font-medium">{t('settings.notice.title')}</p>
              <p className="mt-1 text-sm text-base-content/60">
                {t('settings.notice.missing', {
                  count: missing.length,
                  names: missing.map((name) => name.split(' ')[0]).join(', ')
                })}
              </p>
            </div>
            <Button
              type="button"
              aria-label={t('settings.notice.close')}
              size="xs"
              shape="square"
              onClick={() => {
                setNotice(0)
                setPaused(false)
              }}
            >
              ×
            </Button>
          </Alert>
        ) : null}
      </div>
    </div>
  )
}
