import { Module } from '@nestjs/common'
import { DataAccessAdminDirectoryRepository } from '../postgres/admin-directory/data-access-admin-directory.repository'
import { AdminDirectoryController } from './admin-directory.controller'
import { AdminDirectoryGuard } from './admin-directory.guard'
import { AdminDirectoryRepository } from './admin-directory.repository'

@Module({
  controllers: [AdminDirectoryController],
  providers: [
    AdminDirectoryGuard,
    {
      provide: AdminDirectoryRepository,
      useClass: DataAccessAdminDirectoryRepository,
    },
  ],
})
export class AdminDirectoryModule {}
