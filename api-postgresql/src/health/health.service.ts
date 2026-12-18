import { Injectable, Logger } from '@nestjs/common'
import { describeFailure, stackFrames } from '../shared/describe-error'
import { DatabaseCheck } from './database-check'

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name)

  constructor(private readonly database: DatabaseCheck) {}

  async databaseResponds(): Promise<boolean> {
    try {
      await this.database.check()
      return true
    } catch (error) {
      this.logger.error(describeFailure(error), stackFrames(error))
      return false
    }
  }
}
