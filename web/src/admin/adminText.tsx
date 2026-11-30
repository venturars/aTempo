import { createContext, useContext, useMemo } from 'react'
import es from './locales/es.json'
import en from './locales/en.json'

const messages = { es, en }

export type AdminLanguage = keyof typeof messages

type Plural = { zero?: string; one: string; other: string }

type Paths<Tree> = {
  [Key in keyof Tree & string]: Tree[Key] extends string | Plural
    ? Key
    : `${Key}.${Paths<Tree[Key]>}`
}[keyof Tree & string]

export type AdminTextKey = Paths<typeof es>

export type AdminTextValues = Record<string, string | number>

export type AdminError = AdminTextKey | { server: string }

export type AdminMessage = { key: AdminTextKey; values?: AdminTextValues }

export type AdminLocale = { lang: AdminLanguage; region: string }

const AdminLocaleContext = createContext<AdminLocale>({ lang: 'es', region: 'es-ES' })

export const AdminLocaleProvider = AdminLocaleContext.Provider

function lookup(tree: unknown, key: string): string | Plural | undefined {
  let node = tree
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) {
      return undefined
    }
    node = (node as Record<string, unknown>)[part]
  }
  return node as string | Plural | undefined
}

function pluralForm(entry: Plural, count: number, region: string): string {
  if (count === 0 && entry.zero !== undefined) {
    return entry.zero
  }
  return new Intl.PluralRules(region).select(count) === 'one' ? entry.one : entry.other
}

export function adminText(
  locale: AdminLocale,
  key: AdminTextKey,
  values: AdminTextValues = {}
): string {
  const entry = lookup(messages[locale.lang], key) ?? lookup(messages.es, key) ?? key
  const template =
    typeof entry === 'string' ? entry : pluralForm(entry, Number(values.count ?? 0), locale.region)
  return template.replace(/\{(\w+)\}/g, (hole, name: string) =>
    name in values ? String(values[name]) : hole
  )
}

export function useAdminText(): (key: AdminTextKey, values?: AdminTextValues) => string {
  const locale = useContext(AdminLocaleContext)
  return (key, values) => adminText(locale, key, values)
}

export function useAdminMessages(): (messages: AdminMessage[]) => string {
  const locale = useContext(AdminLocaleContext)
  return (messages) =>
    messages.map((message) => adminText(locale, message.key, message.values)).join(' ')
}

export function useAdminErrorText(): (error: AdminError) => string {
  const locale = useContext(AdminLocaleContext)
  return (error) => (typeof error === 'string' ? adminText(locale, error) : error.server)
}

export function useAdminDate(): (date: string) => string {
  const { region } = useContext(AdminLocaleContext)
  const format = useMemo(
    () => new Intl.DateTimeFormat(region, { dateStyle: 'long', timeZone: 'UTC' }),
    [region]
  )
  return (date) => format.format(new Date(`${date}T12:00:00Z`))
}

export function useAdminNumber(): (value: number) => string {
  const { region } = useContext(AdminLocaleContext)
  const format = useMemo(() => new Intl.NumberFormat(region), [region])
  return (value) => format.format(value)
}

export function useWeekdayNames(): (day: number) => string {
  const { region } = useContext(AdminLocaleContext)
  const format = useMemo(
    () => new Intl.DateTimeFormat(region, { weekday: 'long', timeZone: 'UTC' }),
    [region]
  )
  return (day) => {
    const name = format.format(new Date(Date.UTC(2026, 0, 4 + day, 12)))
    return name.charAt(0).toLocaleUpperCase(region) + name.slice(1)
  }
}
