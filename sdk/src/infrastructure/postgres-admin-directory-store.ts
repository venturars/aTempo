import type {
  AdminDirectoryRevision,
  AdminDirectoryState,
  AdminDirectoryStore,
} from '../domain/admin-directory-state'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

type AdminDirectoryClientInput = {
  readApiUrl: () => string | undefined
  readToken: () => string | undefined
  fetch?: typeof globalThis.fetch
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDirectoryState(value: unknown): value is AdminDirectoryState {
  return (
    isRecord(value) &&
    (value.version === 1 || value.version === 2) &&
    [
      'organizations',
      'people',
      'courses',
      'enrollments',
      'planningCourses',
      'sessions',
    ].every(
      (name) =>
        Array.isArray(value[name]) &&
        (value[name] as unknown[]).every(isRecord),
    ) &&
    (value.version === 1 ||
      (Array.isArray(value.planningCourseReceipts) &&
        value.planningCourseReceipts.every(isRecord)))
  )
}

function isDirectoryRevision(value: unknown): value is AdminDirectoryRevision {
  return (
    isRecord(value) &&
    typeof value.revision === 'number' &&
    Number.isSafeInteger(value.revision) &&
    (value.revision === 0
      ? value.state === null
      : value.revision > 0 && isDirectoryState(value.state))
  )
}

function unavailable(cause?: unknown): Result<never> {
  return err(
    new AppError(
      'PERSISTENCE',
      'La persistencia de la administración no está disponible.',
      cause,
      'POSTGRES_ADMIN_DIRECTORY_UNAVAILABLE',
    ),
  )
}

export function createPostgresAdminDirectoryStore(
  input: AdminDirectoryClientInput,
): AdminDirectoryStore {
  const fetch = input.fetch ?? globalThis.fetch.bind(globalThis)

  async function request(
    pathSuffix = '',
    init?: RequestInit,
  ): Promise<Result<Response>> {
    const base = input.readApiUrl()?.trim().replace(/\/+$/, '')
    const token = input.readToken()?.trim()
    if (!base || !token) {
      return err(
        new AppError(
          'CONFIGURATION',
          'La persistencia de la administración no está configurada.',
          undefined,
          'POSTGRES_ADMIN_DIRECTORY_UNAVAILABLE',
        ),
      )
    }
    try {
      return ok(
        await fetch(`${base}/internal/admin-directory-state${pathSuffix}`, {
          ...init,
          headers: {
            ...init?.headers,
            Authorization: `Bearer ${token}`,
          },
          signal: AbortSignal.timeout(5000),
          redirect: 'error',
        }),
      )
    } catch (error) {
      return unavailable(error)
    }
  }

  return {
    async read() {
      const response = await request('?format=2')
      if (!response.ok) return response
      if (!response.value.ok) return unavailable()
      try {
        const body: unknown = await response.value.json()
        return isDirectoryRevision(body) ? ok(body) : unavailable()
      } catch (error) {
        return unavailable(error)
      }
    },
    async save(command) {
      const response = await request('', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command),
      })
      if (!response.ok) return response
      if (response.value.status === 409) return ok(false)
      return response.value.ok ? ok(true) : unavailable()
    },
  }
}
