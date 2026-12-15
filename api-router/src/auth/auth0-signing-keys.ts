import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { auth0RequestTimeoutMs } from './auth0-config'
import { Auth0RsaKey, isAuth0RsaKey, isRecord } from './auth0-shapes'

const jwksCacheDurationMs = 5 * 60_000

// Claves públicas con las que Auth0 firma los tokens, guardadas 5 minutos.
@Injectable()
export class Auth0SigningKeys {
  private cachedKeys: Auth0RsaKey[] = []
  private cachedKeysUntil = 0

  async findSigningKey(
    issuer: string,
    kid: string,
  ): Promise<Auth0RsaKey | undefined> {
    const keys = await this.listKeys(issuer)
    const key = keys.find((candidate) => candidate.kid === kid)
    if (key !== undefined) return key

    // Auth0 puede haber publicado una clave nueva: se piden una vez más.
    const newKeys = await this.downloadKeys(issuer)
    return newKeys.find((candidate) => candidate.kid === kid)
  }

  private async listKeys(issuer: string): Promise<Auth0RsaKey[]> {
    if (this.cachedKeys.length > 0 && this.cachedKeysUntil > Date.now()) {
      return this.cachedKeys
    }
    return this.downloadKeys(issuer)
  }

  private async downloadKeys(issuer: string): Promise<Auth0RsaKey[]> {
    const rawKeys = await this.requestKeySet(issuer).catch(() => {
      throw new ServiceUnavailableException({
        code: 'AUTH_PROVIDER_UNAVAILABLE',
      })
    })
    this.cachedKeys = rawKeys.filter(isAuth0RsaKey)
    this.cachedKeysUntil = Date.now() + jwksCacheDurationMs
    return this.cachedKeys
  }

  private async requestKeySet(issuer: string): Promise<unknown[]> {
    const response = await fetch(`${issuer}.well-known/jwks.json`, {
      signal: AbortSignal.timeout(auth0RequestTimeoutMs),
    })
    if (!response.ok) throw new Error('JWKS request failed')

    const keySet: unknown = await response.json()
    if (!isRecord(keySet) || !Array.isArray(keySet.keys))
      throw new Error('JWKS response is invalid')

    return keySet.keys
  }
}
