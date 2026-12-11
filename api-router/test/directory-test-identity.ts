import { UnauthorizedException } from '@nestjs/common'
import { createSdk } from 'atempo-sdk'
import type { IdentityProvider } from '../src/auth/identity-provider'

export const adminAuthorization = { Authorization: 'Bearer test-token' }
export const otherAdminAuthorization = { Authorization: 'Bearer other-admin' }

const testEmails: ReadonlyMap<string, string> = new Map([
  ['test-token', 'profesor@atempo.test'],
  ['web-token', 'profesor@atempo.test'],
  ['other-admin', 'otra@atempo.test'],
  ['student-token', 'ada.lopez@clase.test'],
])

export const directoryTestIdentity: Pick<
  IdentityProvider,
  'verifyAccessToken'
> = {
  async verifyAccessToken(token: string): Promise<{ email: string }> {
    const email = testEmails.get(token)
    if (!email) throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
    return { email }
  },
}

export function createDirectoryTestingSdk() {
  return createSdk({
    readPostgresApiUrl: () => 'http://api-postgresql.test',
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 'ok' }),
    }),
  })
}
