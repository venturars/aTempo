import {
  adminResponse,
  connectionFailure,
  createDirectoryApi,
  createPlanningApi,
  expiredSession,
  type AdminApi,
  type AdminRequest
} from '@web/admin/adminApi'
import { useSessionStore } from '../session/sessionStore'
import { normalizeEmail } from '../student/studentAccounts'

const request: AdminRequest = async (path, method, body, idempotencyKey) => {
  try {
    const result = await window.api.router.request({ method, path, body, idempotencyKey })
    return result.kind === 'response'
      ? adminResponse(result.status, result.body)
      : connectionFailure
  } catch {
    return connectionFailure
  }
}

export const routerAdminApi: AdminApi = {
  ...createDirectoryApi(request),
  planning: createPlanningApi(request),
  accessGrantedAtSignIn: true,
  readSessionPerson: async (signal) => {
    const { email, sessionVersion } = useSessionStore.getState()
    try {
      const user = await window.api.auth.me()
      if (signal?.aborted || useSessionStore.getState().sessionVersion !== sessionVersion) {
        return connectionFailure
      }
      if (user === null) return expiredSession
      if (normalizeEmail(user.email) !== email) return expiredSession
      return { ok: true, value: user.person ?? null }
    } catch {
      return connectionFailure
    }
  }
}
