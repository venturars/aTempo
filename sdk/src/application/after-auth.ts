import { parseEmail, type Email } from '../domain/email'
import { Person } from '../domain/person'
import { PersonRepository } from '../domain/person-repository'
import { AppError } from '../shared/app-error'
import { err, ok, Result } from '../shared/result'

export type AfterAuthInput = { email: string }

export type AfterAuthValue = {
  email: string
  person: Person | null
}

export type AfterAuthDeps = {
  readPostgresApiUrl: () => string | undefined
  checkHealth: (postgresApiUrl: string) => Promise<Result<void>>
  persons: PersonRepository
}

export function createCheckAuthenticatedEmail(
  deps: Pick<AfterAuthDeps, 'readPostgresApiUrl' | 'checkHealth'>,
) {
  return async function checkAuthenticatedEmail({
    email,
  }: AfterAuthInput): Promise<Result<Email>> {
    const normalized = parseEmail(email)
    if (!normalized.ok) {
      return normalized
    }

    const postgresApiUrl = deps.readPostgresApiUrl()?.trim()
    if (!postgresApiUrl) {
      return err(new AppError('CONFIGURATION', 'Falta API_POSTGRESQL_URL.'))
    }

    const health = await deps.checkHealth(postgresApiUrl)
    return health.ok ? normalized : health
  }
}

export function createAfterAuth(deps: AfterAuthDeps) {
  const checkAuthenticatedEmail = createCheckAuthenticatedEmail(deps)
  return async function afterAuth(
    input: AfterAuthInput,
  ): Promise<Result<AfterAuthValue>> {
    const normalized = await checkAuthenticatedEmail(input)
    if (!normalized.ok) return normalized
    const person = await deps.persons.findByEmail(normalized.value)
    return ok({
      email: normalized.value,
      person: person?.invitationStatus === 'active' ? person : null,
    })
  }
}
