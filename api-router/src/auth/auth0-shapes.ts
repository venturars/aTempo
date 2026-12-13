// Los datos externos se validan antes de usarlos como claims o claves RSA.
import type { JsonWebKey as CryptoJsonWebKey } from 'node:crypto'

export type JwtHeader = { alg: 'RS256'; kid: string }

export type JwtPayload = {
  aud: string | string[]
  email: string
  email_verified?: unknown
  exp: number
  iss: string
  nbf?: number
  sub: string
}

export type Auth0RsaKey = CryptoJsonWebKey & {
  kid: string
  kty: 'RSA'
  n: string
  e: string
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isJwtHeader(value: unknown): value is JwtHeader {
  return (
    isRecord(value) && value.alg === 'RS256' && typeof value.kid === 'string'
  )
}

export function isJwtPayload(value: unknown): value is JwtPayload {
  if (!isRecord(value)) return false

  const audienceIsValid =
    typeof value.aud === 'string' ||
    (Array.isArray(value.aud) &&
      value.aud.every((audience: unknown) => typeof audience === 'string'))

  return (
    audienceIsValid &&
    typeof value.exp === 'number' &&
    typeof value.iss === 'string' &&
    (value.nbf === undefined || typeof value.nbf === 'number') &&
    typeof value.sub === 'string' &&
    value.sub.length > 0 &&
    typeof value.email === 'string' &&
    value.email.trim() !== ''
  )
}

export function isAuth0RsaKey(value: unknown): value is Auth0RsaKey {
  return (
    isRecord(value) &&
    value.kty === 'RSA' &&
    typeof value.kid === 'string' &&
    typeof value.n === 'string' &&
    typeof value.e === 'string'
  )
}
