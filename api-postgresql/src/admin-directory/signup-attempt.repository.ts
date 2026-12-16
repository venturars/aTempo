export type SignupAttemptInput = {
  key: string
  emailHash: string
  lease: string
}
export abstract class SignupAttemptRepository {
  abstract deleteExpired(): Promise<void>
  abstract reserve(
    input: SignupAttemptInput,
  ): Promise<string | null | undefined>
  abstract confirm(
    input: SignupAttemptInput & { subject: string },
  ): Promise<boolean>
  abstract release(input: SignupAttemptInput): Promise<void>
  abstract discardRejected(input: SignupAttemptInput): Promise<boolean>
}
