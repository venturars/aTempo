import { isEmail } from 'class-validator'
import { isProductionPersistence } from './persistence.config'

type SmtpSecurity = 'starttls' | 'implicit' | 'local'

type SmtpCredentials = { user: string; pass: string }

export type InvitationSmtpConfig = {
  host: string
  port: number
  from: string
  security: SmtpSecurity
  credentials?: SmtpCredentials
}

const defaultSmtpPorts = { starttls: 587, implicit: 465, local: 1025 }
const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1'])

export function readInvitationSmtpConfig(
  env: NodeJS.ProcessEnv = process.env,
): InvitationSmtpConfig | undefined {
  const host = env.ATEMPO_INVITATION_SMTP_HOST?.trim()
  const from = env.ATEMPO_INVITATION_SMTP_FROM?.trim()
  const security = env.ATEMPO_INVITATION_SMTP_SECURITY?.trim() || 'starttls'
  if (!host || !from || !isEmail(from) || /[\r\n]/.test(from)) return
  if (
    security !== 'starttls' &&
    security !== 'implicit' &&
    security !== 'local'
  )
    return

  const port = Number(
    env.ATEMPO_INVITATION_SMTP_PORT?.trim() || defaultSmtpPorts[security],
  )
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return

  const user = env.ATEMPO_INVITATION_SMTP_USER?.trim()
  const pass = env.ATEMPO_INVITATION_SMTP_PASSWORD
  if (Boolean(user) !== Boolean(pass)) return
  if (
    security === 'local' &&
    (!loopbackHosts.has(host) ||
      env.NODE_ENV === 'production' ||
      isProductionPersistence(env) ||
      user)
  )
    return

  return {
    host: security === 'local' && host === 'localhost' ? '127.0.0.1' : host,
    port,
    from,
    security,
    ...(user && pass ? { credentials: { user, pass } } : {}),
  }
}
