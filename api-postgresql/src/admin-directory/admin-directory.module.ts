import { DataAccessSignupAttemptRepository } from '../postgres/admin-directory/data-access-signup-attempt.repository'
import { SignupAttemptRepository } from './signup-attempt.repository'
import { SignupAttemptCleanup } from './signup-attempt-cleanup'
import { Module } from '@nestjs/common'
import { SignupAttemptController } from './signup-attempt.controller'
import { DataAccessAdminDirectoryRepository } from '../postgres/admin-directory/data-access-admin-directory.repository'
import { AdminDirectoryController } from './admin-directory.controller'
import { AdminDirectoryGuard } from './admin-directory.guard'
import { AdminDirectoryRepository } from './admin-directory.repository'

@Module({
  controllers: [AdminDirectoryController, SignupAttemptController],
  providers: [
    SignupAttemptCleanup,
    AdminDirectoryGuard,
    {
      provide: SignupAttemptRepository,
      useClass: DataAccessSignupAttemptRepository,
    },
    {
      provide: AdminDirectoryRepository,
      useClass: DataAccessAdminDirectoryRepository,
    },
  ],
})
export class AdminDirectoryModule {}
