import { isEmail } from 'class-validator'
import MailComposer from 'nodemailer/lib/mail-composer'
import SMTPConnection from 'nodemailer/lib/smtp-connection'
import type { InvitationSmtpConfig } from '../config/invitation-smtp.config'
import type { InvitationEmail, InvitationMailer } from './invitation-mailer'

const smtpTimeoutMs = 6_000

export class InvitationSmtpMailer implements InvitationMailer {
  constructor(private readonly config: InvitationSmtpConfig | undefined) {}

  async send(email: InvitationEmail): Promise<boolean> {
    const config = this.config
    if (!config || !isEmail(email.recipient) || /[\r\n]/.test(email.recipient))
      return false

    const deadline = Math.min(
      Date.parse(email.reservedUntil),
      Date.now() + smtpTimeoutMs,
    )
    const message = await new MailComposer({
      from: { name: 'aTempo', address: config.from },
      to: { name: '', address: email.recipient },
      subject: 'Activa tu cuenta de aTempo',
      text: [
        'Te han invitado a aTempo. Abre este enlace para activar tu cuenta:',
        email.activationUrl,
        'El enlace solo se puede usar una vez y caduca a las 48 horas.',
      ].join('\n\n'),
      disableFileAccess: true,
      disableUrlAccess: true,
    })
      .compile()
      .build()
    return sendWithDeadline(config, email.recipient, message, deadline)
  }
}

function sendWithDeadline(
  config: InvitationSmtpConfig,
  recipient: string,
  message: Buffer,
  deadline: number,
): Promise<boolean> {
  const remaining = deadline - Date.now()
  if (!Number.isFinite(remaining) || remaining <= 0)
    return Promise.resolve(false)

  const connection = new SMTPConnection({
    host: config.host,
    port: config.port,
    secure: config.security === 'implicit',
    requireTLS: config.security === 'starttls',
    ignoreTLS: config.security === 'local',
    connectionTimeout: remaining,
    greetingTimeout: remaining,
    dnsTimeout: remaining,
    socketTimeout: remaining,
    socketCloseTimeout: 0,
    logger: false,
    debug: false,
  })

  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => finish(false), remaining)

    function finish(accepted: boolean) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      connection.close()
      resolve(accepted)
    }

    function send() {
      if (settled || Date.now() >= deadline) return finish(false)
      connection.send(
        { from: config.from, to: [recipient] },
        message,
        (error, info) => {
          finish(
            !error && info.accepted.length === 1 && info.rejected.length === 0,
          )
        },
      )
    }

    connection.on('error', () => finish(false))
    connection.once('end', () => finish(false))
    connection.connect((error) => {
      if (error || settled || Date.now() >= deadline) return finish(false)
      if (!config.credentials) return send()
      connection.login(config.credentials, (authError) => {
        if (authError) return finish(false)
        send()
      })
    })
  })
}
