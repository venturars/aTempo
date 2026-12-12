import type { Request } from 'express'
import { accessCookieName, readCookie } from '../shared/cookies'

export function directoryAuthorization({
  headers,
}: Pick<Request, 'headers'>): string | undefined {
  if (headers.authorization !== undefined) return headers.authorization
  const accessToken = readCookie(headers.cookie, accessCookieName)
  return accessToken === undefined ? undefined : `Bearer ${accessToken}`
}
