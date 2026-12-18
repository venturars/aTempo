import { createHmac, timingSafeEqual } from 'node:crypto'
import { UnauthorizedException } from '@nestjs/common'
import { readAuth0Config } from './auth0-config'
import type { SignupRecoveryClaims } from './identity-provider'

function sign(payload: string): Buffer {
  const key = createHmac('sha256', readAuth0Config().clientSecret)
    .update('atempo/signup-recovery/v1')
    .digest()
  return createHmac('sha256', key).update(payload).digest()
}

export function createSignupRecoveryProof(
  claims: SignupRecoveryClaims,
): string {
  const payload = Buffer.from(
    JSON.stringify({ ...claims, expiresAt: Date.now() + 30 * 60 * 1000 }),
  ).toString('base64url')
  return `${payload}.${sign(payload).toString('base64url')}`
}

export function readSignupRecoveryProof(
  proof: string | undefined,
  email: string,
  key: string | undefined,
  allowExpired?: boolean,
): string {
  const invalid = () =>
    new UnauthorizedException({ code: 'INVALID_CREDENTIALS' })
  if (!proof || proof.length > 4096 || !key) throw invalid()
  const parts = proof.split('.')
  if (parts.length !== 2) throw invalid()
  const [payload, signature] = parts
  const actual = Buffer.from(signature, 'base64url')
  const expected = sign(payload)
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw invalid()
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    )
    if (
      typeof claims !== 'object' ||
      claims === null ||
      !('email' in claims) ||
      !('key' in claims) ||
      !('subject' in claims) ||
      !('expiresAt' in claims) ||
      typeof claims.expiresAt !== 'number' ||
      (!allowExpired && claims.expiresAt <= Date.now()) ||
      claims.email !== email ||
      claims.key !== key ||
      typeof claims.subject !== 'string' ||
      !claims.subject
    )
      throw invalid()
    return claims.subject
  } catch {
    throw invalid()
  }
}
