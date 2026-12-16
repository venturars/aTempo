import { createHash } from 'node:crypto'
import {
  BadRequestException,
  Injectable,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common'
import { isUUID } from 'class-validator'

const signupRetryMaxAgeMs = 30 * 60 * 1000
const maxSignupAttempts = 4096

export type RegistrationProgress = {
  confirmedUserId?: string
  onAccountCreated(userId: string): void
}

type SignupAttempt = {
  emailHash: string
  running: boolean
  confirmedUserId?: string
  expiresAt?: number
  expiration?: NodeJS.Timeout
}

@Injectable()
export class SignupRetry implements OnModuleDestroy {
  private readonly attempts = new Map<string, SignupAttempt>()

  async register<T>(
    idempotencyKey: string,
    email: string,
    register: (progress: RegistrationProgress) => Promise<T>,
  ): Promise<T> {
    if (!isUUID(idempotencyKey, '4')) {
      throw new BadRequestException({ code: 'VALIDATION' })
    }
    const key = idempotencyKey.toLowerCase()
    const attempt = this.reserveAttempt(key, email)

    try {
      return await register({
        confirmedUserId: attempt.confirmedUserId,
        onAccountCreated: (userId) =>
          this.rememberAccount(key, attempt, userId),
      })
    } finally {
      attempt.running = false
      if (attempt.confirmedUserId === undefined) this.attempts.delete(key)
    }
  }

  onModuleDestroy(): void {
    for (const attempt of this.attempts.values())
      clearTimeout(attempt.expiration)
    this.attempts.clear()
  }

  private reserveAttempt(key: string, email: string): SignupAttempt {
    const emailHash = createHash('sha256')
      .update(key)
      .update(email)
      .digest('hex')
    let existing = this.attempts.get(key)
    if (existing?.expiresAt !== undefined && existing.expiresAt <= Date.now()) {
      this.expireConfirmation(key, existing)
      if (!existing.running) existing = undefined
    }
    if (existing !== undefined && existing.emailHash !== emailHash) {
      throw new BadRequestException({ code: 'INVALID_SIGNUP' })
    }
    if (
      existing?.running ||
      (existing === undefined && this.attempts.size >= maxSignupAttempts)
    ) {
      throw new ServiceUnavailableException({
        code: 'SIGNUP_RETRY_UNAVAILABLE',
      })
    }
    const attempt = existing ?? { emailHash, running: false }
    attempt.running = true
    this.attempts.set(key, attempt)
    return attempt
  }

  private rememberAccount(
    key: string,
    attempt: SignupAttempt,
    userId: string,
  ): void {
    attempt.confirmedUserId = userId
    attempt.expiresAt = Date.now() + signupRetryMaxAgeMs
    // La confirmación sigue disponible si se pierde la respuesta de registro.
    attempt.expiration = setTimeout(
      () => this.expireConfirmation(key, attempt),
      signupRetryMaxAgeMs,
    ).unref()
  }

  private expireConfirmation(key: string, attempt: SignupAttempt): void {
    if (this.attempts.get(key) !== attempt) return
    clearTimeout(attempt.expiration)
    attempt.expiration = undefined
    attempt.expiresAt = undefined
    attempt.confirmedUserId = undefined
    if (!attempt.running) this.attempts.delete(key)
  }
}
