import {
  adminResponse,
  connectionFailure,
  createDirectoryApi,
  createSchedulingApi,
  expiredSession,
  type AdminApi,
  type AdminRequest
} from '@web/admin/adminApi'

const request: AdminRequest = async (path, method, body) => {
  try {
    const result = await window.api.router.request({ method, path, body })
    return result.kind === 'response'
      ? adminResponse(result.status, result.body)
      : connectionFailure
  } catch {
    return connectionFailure
  }
}

export const routerAdminApi: AdminApi = {
  ...createDirectoryApi(request),
  scheduling: createSchedulingApi(request),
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
