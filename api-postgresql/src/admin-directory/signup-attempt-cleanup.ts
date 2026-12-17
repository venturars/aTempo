import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common'
import { SignupAttemptRepository } from './signup-attempt.repository'

@Injectable()
export class SignupAttemptCleanup implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SignupAttemptCleanup.name)
  private timer?: ReturnType<typeof setInterval>
  private cleaning = false

  constructor(private readonly attempts: SignupAttemptRepository) {}

  onModuleInit(): void {
    void this.clean()
    this.timer = setInterval(() => void this.clean(), 60_000)
    this.timer.unref()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
  }

  private async clean(): Promise<void> {
    if (this.cleaning) return
    this.cleaning = true
    try {
      await this.attempts.deleteExpired()
    } catch {
      this.logger.warn('Could not remove expired signup attempts')
    } finally {
      this.cleaning = false
    }
  }
}
