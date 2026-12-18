import { create } from 'zustand'
import { useSessionStore } from '../session/sessionStore'
import { storageKeys } from '../storageKeys'
import { exampleStudent, normalizeEmail, type StudentAccount } from './studentExample'

const accountsKey = storageKeys.accounts

type StudentAccountsState = {
  accounts: StudentAccount[]
  findByEmail: (email: string) => StudentAccount | undefined
}

function readAccounts(): StudentAccount[] {
  try {
    const raw = localStorage.getItem(accountsKey)
    if (raw === null) return [exampleStudent]
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [exampleStudent]
    // Conserva los datos de presentación y elimina las marcas y contraseñas de la demo local.
    const accounts = parsed.map(readAccount).filter((account) => account !== null)
    if (accounts.length === 0) return [exampleStudent]
    const migrated = JSON.stringify(accounts)
    if (accounts.length === parsed.length && migrated !== raw) {
      try {
        localStorage.setItem(accountsKey, migrated)
      } catch {
        // Los perfiles ya leídos sirven aunque el almacenamiento rechace la migración.
      }
    }
    return accounts
  } catch {
    return [exampleStudent]
  }
}

function readAccount(value: unknown): StudentAccount | null {
  if (typeof value !== 'object' || value === null) return null
  const { email, name, firstName, lastName, identificationDocument } = value as Record<
    string,
    unknown
  >
  if (typeof email !== 'string' || typeof name !== 'string') return null
  return {
    email,
    name,
    firstName: typeof firstName === 'string' ? firstName : undefined,
    lastName: typeof lastName === 'string' ? lastName : undefined,
    identificationDocument:
      typeof identificationDocument === 'string' ? identificationDocument : undefined
  }
}

export const useStudentAccountsStore = create<StudentAccountsState>((_set, get) => ({
  accounts: readAccounts(),
  findByEmail: (email) => {
    const wanted = normalizeEmail(email)
    return get().accounts.find((account) => normalizeEmail(account.email) === wanted)
  }
}))

let studentDemoPreview: 'disabled' | 'enabled' | 'launched' = 'disabled'

export function enableStudentDemoPreview(): void {
  const params = new URLSearchParams(window.location.search)
  studentDemoPreview = params.get('demo') === 'true' ? 'launched' : 'enabled'
}

export function usesStudentDemoPreview(): boolean {
  if (studentDemoPreview === 'disabled') return false
  if (studentDemoPreview === 'launched') return true
  const params = new URLSearchParams(window.location.search)
  const dashboard = window.location.pathname === '/student/dashboard'
  return params.get('demo') === 'true' || (dashboard && (params.has('hora') || params.has('dia')))
}

export function useCurrentStudent(): StudentAccount {
  const email = useSessionStore((state) => state.email)
  const studentName = useSessionStore((state) => state.studentName)
  const demo = usesStudentDemoPreview()
  const account = useStudentAccountsStore((state) =>
    demo ? state.findByEmail(email ?? exampleStudent.email) : undefined
  )
  if (demo && account !== undefined) return account
  return { email: email ?? '', name: studentName ?? email ?? '' }
}
