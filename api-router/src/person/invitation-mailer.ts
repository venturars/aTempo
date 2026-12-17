export const INVITATION_MAILER = Symbol('INVITATION_MAILER')

export type InvitationEmail = {
  readonly recipient: string
  readonly activationUrl: string
  readonly reservedUntil: string
}

export interface InvitationMailer {
  send(email: InvitationEmail): Promise<boolean>
}
