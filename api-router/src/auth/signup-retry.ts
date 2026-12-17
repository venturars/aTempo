import { createHash, randomUUID } from 'node:crypto'
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common'
import { isUUID } from 'class-validator'

export type RegistrationProgress = {
  confirmedUserId?: string
  onAccountCreated(userId: string): Promise<void>
  onSignupNotCreated(): Promise<void>
}

type Attempt = { key: string; emailHash: string; lease: string }

@Injectable()
export class SignupRetry {
  async register<T>(
    idempotencyKey: string,
    email: string,
    register: (progress: RegistrationProgress) => Promise<T>,
  ): Promise<T> {
    if (!isUUID(idempotencyKey, '4'))
      throw new BadRequestException({ code: 'VALIDATION' })
    const normalizedKey = idempotencyKey.toLowerCase()
    const attempt: Attempt = {
      key: createHash('sha256').update(normalizedKey).digest('hex'),
      emailHash: createHash('sha256')
        .update(normalizedKey)
        .update(email)
        .digest('hex'),
      lease: randomUUID(),
    }
    const reserved = await this.request('reserve', attempt)
    if (reserved.reserved === false)
      throw new ServiceUnavailableException({ code: 'SIGNUP_RETRY_UNRESOLVED' })
    if (reserved.reserved !== true) throw this.unavailable()
    const subject = reserved.subject
    if (subject !== null && typeof subject !== 'string')
      throw this.unavailable()
    try {
      return await register({
        confirmedUserId: subject ?? undefined,
        onAccountCreated: async (userId) => {
          const response = await this.request('confirm', attempt, userId)
          if (response.confirmed !== true) throw this.unavailable()
        },
        onSignupNotCreated: async () => {
          const response = await this.request('discard', attempt)
          if (response.discarded !== true) throw this.unavailable()
        },
      })
    } finally {
      await this.request('release', attempt).catch(() => undefined)
    }
  }

  private async request(
    operation: string,
    attempt: Attempt,
    subject?: string,
  ): Promise<Record<string, unknown>> {
    const base = process.env.API_POSTGRESQL_URL?.trim().replace(/\/+$/, '')
    const token = process.env.ATEMPO_ADMIN_STATE_TOKEN?.trim()
    if (!base || !token) throw this.unavailable()
    try {
      const response = await fetch(`${base}/internal/signup-attempt`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ operation, ...attempt, subject }),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      })
      if (!response.ok) throw this.unavailable()
      const result: unknown = await response.json()
      if (!result || typeof result !== 'object' || Array.isArray(result))
        throw this.unavailable()
      return result as Record<string, unknown>
    } catch {
      throw this.unavailable()
    }
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({ code: 'SIGNUP_RETRY_UNAVAILABLE' })
  }
}
