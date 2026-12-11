import { create } from 'zustand'
import { useSessionStore } from '../session/sessionStore'
import { storageKeys } from '../storageKeys'
import {
  exampleStudent,
  normalizeEmail,
  type ClassEntry,
  type StudentAccount
} from './studentExample'
import { clockTime } from './attendanceStatus'
import { dateKey, dateKeyFromOldLabel } from './studentDate'
import type { StudentMessage } from './studentMessage'

const accountsKey = storageKeys.accounts
// Se conserva la versión aunque Reintentar ya haya guardado el fichaje.
const confirmedArrivalVersions = new Map<string, number>()

type HistoryLoadStatus = 'empty' | 'ready' | 'readError' | 'migrationError'

type PendingArrival = { email: string; entry: ClassEntry }

type LoadedAccounts = {
  accounts: StudentAccount[]
  historyLoadStatus: HistoryLoadStatus
  pendingArrivals: PendingArrival[]
}

type StudentAccountsState = LoadedAccounts & {
  reloadAccounts: () => void
  findByEmail: (email: string) => StudentAccount | undefined
  findEntry: (email: string, date: string) => ClassEntry | undefined
  recordEntry: (email: string, entry: ClassEntry) => void
}

type StoredAccounts =
  | { status: 'empty' | 'readError' }
  | { status: 'ready'; accounts: StudentAccount[]; needsMigration: boolean }

function copyExample(): StudentAccount {
  return {
    ...exampleStudent,
    history: exampleStudent.history.map((entry) => ({ ...entry }))
  }
}

function readStoredAccounts(): StoredAccounts {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(accountsKey)
    if (raw === null) return { status: 'empty' }

    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { status: 'readError' }
    if (parsed.length === 0) return { status: 'empty' }

    // Descarta contraseñas que dejaron las versiones locales anteriores de la demo.
    const accounts = parsed.filter(isStudentAccount).map((account) => {
      const safeAccount = { ...account, history: readHistory(account.history) }
      delete safeAccount.password
      return safeAccount
    })
    if (accounts.length === 0) return { status: 'readError' }

    return {
      status: 'ready',
      accounts,
      needsMigration: JSON.stringify(parsed) !== JSON.stringify(accounts)
    }
  } catch {
    return { status: 'readError' }
  }
}

function addPendingArrivals(
  accounts: StudentAccount[],
  pendingArrivals: PendingArrival[]
): StudentAccount[] {
  return accounts.map((account) => {
    const email = normalizeEmail(account.email)
    let history = account.history
    for (const pending of pendingArrivals) {
      if (pending.email !== email) continue
      const { date, arrival, status } = pending.entry
      const previous = history.find((entry) => entry.date === date)
      if (previous === undefined) {
        history = [pending.entry, ...history]
      } else if (previous.arrival !== arrival || previous.status !== status) {
        history = history.map((entry) =>
          entry === previous ? { ...entry, arrival, status } : entry
        )
      }
    }
    return history === account.history ? account : { ...account, history }
  })
}

function loadAccounts(
  pendingArrivals: PendingArrival[] = [],
  previous?: LoadedAccounts
): LoadedAccounts {
  const stored = readStoredAccounts()
  if (stored.status === 'readError') {
    const accounts =
      previous && previous.historyLoadStatus !== 'empty'
        ? previous.accounts
        : [{ ...exampleStudent, history: [] }]
    return {
      accounts: addPendingArrivals(accounts, pendingArrivals),
      historyLoadStatus: 'readError',
      pendingArrivals
    }
  }

  const accounts = stored.status === 'ready' ? stored.accounts : [copyExample()]
  const updated = addPendingArrivals(accounts, pendingArrivals)
  const hasNewArrivals = updated.some((account, index) => account !== accounts[index])
  try {
    if (hasNewArrivals || (stored.status === 'ready' && stored.needsMigration)) saveAccounts(updated)
    return {
      accounts: updated,
      historyLoadStatus: hasNewArrivals ? 'ready' : stored.status,
      pendingArrivals: pendingArrivals.filter(
        ({ email }) => !accounts.some((account) => normalizeEmail(account.email) === email)
      )
    }
  } catch {
    return { accounts: updated, historyLoadStatus: 'migrationError', pendingArrivals }
  }
}

function isStudentAccount(value: unknown): value is StudentAccount & { password?: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'email' in value &&
    typeof value.email === 'string' &&
    'name' in value &&
    typeof value.name === 'string' &&
    'history' in value &&
    Array.isArray(value.history)
  )
}

function isStatus(value: unknown): value is ClassEntry['status'] {
  return (
    value === 'presente' ||
    value === 'tarde' ||
    value === 'ausente' ||
    value === 'justificado'
  )
}

function readEntry(value: unknown): ClassEntry | null {
  if (typeof value !== 'object' || value === null) return null
  const entry = value as Record<string, unknown>
  if (!isStatus(entry.status)) return null
  const arrival = typeof entry.arrival === 'string' ? entry.arrival : null
  if (typeof entry.date === 'string') return { date: entry.date, arrival, status: entry.status }
  const date = typeof entry.label === 'string' ? dateKeyFromOldLabel(entry.label) : null
  return date === null ? null : { date, arrival, status: entry.status }
}

function readHistory(history: unknown[]): ClassEntry[] {
  return history.map(readEntry).filter((entry) => entry !== null)
}

function saveAccounts(accounts: StudentAccount[]): void {
  localStorage.setItem(accountsKey, JSON.stringify(accounts))
}

export const useStudentAccountsStore = create<StudentAccountsState>((set, get) => ({
  ...loadAccounts(),
  reloadAccounts: () => {
    const state = get()
    set(loadAccounts(state.pendingArrivals, state))
  },
  findByEmail: (email) => {
    const wanted = normalizeEmail(email)
    return get().accounts.find((account) => normalizeEmail(account.email) === wanted)
  },
  findEntry: (email, date) => {
    const wanted = normalizeEmail(email)
    const { findByEmail, pendingArrivals } = get()
    return (
      findByEmail(wanted)?.history.find((entry) => entry.date === date) ??
      pendingArrivals.find((item) => item.email === wanted && item.entry.date === date)?.entry
    )
  },
  recordEntry: (email, entry) => {
    const state = get()
    const wanted = normalizeEmail(email)
    const otherPendingArrivals = state.pendingArrivals.filter(
      (pending) => pending.email !== wanted || pending.entry.date !== entry.date
    )
    set(loadAccounts([...otherPendingArrivals, { email: wanted, entry }], state))
  }
}))

export function useCurrentStudent(): StudentAccount {
  const email = useSessionStore((state) => state.email)
  const accounts = useStudentAccountsStore((state) => state.accounts)
  const wanted = normalizeEmail(email ?? exampleStudent.email)
  return (
    accounts.find((account) => normalizeEmail(account.email) === wanted) ??
    accounts.find(
      (account) => normalizeEmail(account.email) === normalizeEmail(exampleStudent.email)
    ) ??
    accounts[0]
  )
}

// Lo que pasa al leer el QR o escribir el código: o queda apuntada la entrada, o hay un aviso.
export type CheckInResult =
  { registered: true; arrival: string } | { registered: false; message: StudentMessage }

// Apunta en el historial la llegada que ya aceptó el servidor (POST /check-ins), con su hora y
// su estado: el servidor comprueba el código, la sesión abierta y la matrícula, y decide si es
// presente o tarde. Quien ya entró hoy no se apunta dos veces.
export function recordConfirmedArrival(
  at: Date,
  status: 'present' | 'late',
  email: string | null,
  updatedAt: number | null
): CheckInResult {
  const session = useSessionStore.getState()
  const signInFirst: CheckInResult = {
    registered: false,
    message: { key: 'checkIn.errors.signInFirst' }
  }
  if (email === null || session.profile !== 'student' || session.email !== email) return signInFirst
  const { findByEmail, findEntry, historyLoadStatus, pendingArrivals, recordEntry } =
    useStudentAccountsStore.getState()
  if (historyLoadStatus !== 'readError' && findByEmail(email) === undefined) return signInFirst
  const today = dateKey(at)
  const arrival = clockTime(at)
  const arrivalStatus = status === 'late' ? 'tarde' : 'presente'
  const wanted = normalizeEmail(email)
  const pending = pendingArrivals.find(
    (item) => item.email === wanted && item.entry.date === today
  )?.entry
  const previous = pending ?? findEntry(email, today)
  const arrivalKey = `${wanted}:${today}`
  const previousVersion = confirmedArrivalVersions.get(arrivalKey)
  const hasNewerVersion =
    updatedAt !== null && (previousVersion === undefined || updatedAt > previousVersion)
  const hasStaleVersion = previousVersion !== undefined && !hasNewerVersion
  const matchesPrevious = previous?.arrival === arrival && previous.status === arrivalStatus
  const correctsArrival =
    !matchesPrevious && (pending !== undefined || previousVersion !== undefined)
  const alreadyRecorded =
    previous !== undefined &&
    !correctsArrival &&
    (historyLoadStatus !== 'readError' || previous.arrival !== null)
  const keepPrevious = hasStaleVersion || alreadyRecorded
  if (hasNewerVersion && (!keepPrevious || matchesPrevious)) {
    confirmedArrivalVersions.set(arrivalKey, updatedAt)
  }
  if (keepPrevious) {
    return {
      registered: false,
      message:
        previous === undefined || previous.arrival === null
          ? { key: 'checkIn.errors.alreadyInside' }
          : {
              key: 'checkIn.errors.alreadyInsideSince',
              time: previous.arrival
            }
    }
  }

  recordEntry(email, { date: today, arrival, status: arrivalStatus })
  return { registered: true, arrival }
}
