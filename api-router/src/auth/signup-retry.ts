import { createHmac, timingSafeEqual } from 'node:crypto'

export const signupRetryCookieName = 'atempo_signup_retry'
export const signupRetryMaxAgeMs = 30 * 60 * 1000

export class SignupRetry {
  constructor(private readonly readSecret: () => string) {}

  issue(email: string, userId: string): string {
    const expiresAt = Date.now() + signupRetryMaxAgeMs
    const encodedUserId = Buffer.from(userId).toString('base64url')
    const payload = `${expiresAt}.${encodedUserId}`
    return `${payload}.${this.sign(email, payload)}`
  }

  read(email: string, ticket: string | undefined): string | undefined {
    const parts = ticket?.match(/^(\d{13})\.([\w-]+)\.([\w-]{43})$/)
    if (parts === undefined || parts === null) return undefined

    const [, expiresAt, encodedUserId, signature] = parts
    if (Number(expiresAt) <= Date.now()) return undefined

    const expected = this.sign(email, `${expiresAt}.${encodedUserId}`)
    if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      return undefined
    }
    return Buffer.from(encodedUserId, 'base64url').toString('utf8')
  }

  private sign(email: string, payload: string): string {
    return createHmac('sha256', this.readSecret())
      .update(JSON.stringify([signupRetryCookieName, email, payload]))
      .digest('base64url')
  }
}
