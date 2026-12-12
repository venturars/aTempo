import {
  adminResponse,
  connectionFailure,
  createDirectoryApi,
  createPlanningApi,
  expiredSession,
  type AdminApi,
  type AdminRequest
} from '@web/admin/adminApi'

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
  readSessionPerson: async () => {
    try {
      const user = await window.api.auth.me()
      if (user === null) return expiredSession
      return { ok: true, value: user.person ?? null }
    } catch {
      return connectionFailure
    }
  }
}
