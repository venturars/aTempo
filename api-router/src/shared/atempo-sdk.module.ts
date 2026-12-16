import { Global, Module } from '@nestjs/common'
import { createPostgresAdminDirectoryStore, createSdk } from 'atempo-sdk'
import { readGroqConfig } from '../config/groq.config'
import {
  isProductionPersistence,
  requireProductionEnvironment,
} from '../config/persistence.config'
import { ATEMPO_SDK } from './atempo-sdk.token'

@Global()
@Module({
  providers: [
    {
      provide: ATEMPO_SDK,
      useFactory: () => {
        requireProductionEnvironment()
        const production = isProductionPersistence()
        const readApiUrl = () => process.env.API_POSTGRESQL_URL
        const readToken = () => process.env.ATEMPO_ADMIN_STATE_TOKEN
        const adminState =
          !production && process.env.NODE_ENV === 'test' && !readToken()
            ? undefined
            : createPostgresAdminDirectoryStore({ readApiUrl, readToken })
        return createSdk({
          readGroqConfig,
          attendanceTimeZone:
            process.env.ATEMPO_ATTENDANCE_TIME_ZONE?.trim() || 'UTC',
          attendanceCodeKey:
            process.env.ATEMPO_ATTENDANCE_CODE_KEY?.trim() || readToken(),
          adminState,
          persistence: production ? 'production' : 'development',
        })
      },
    },
  ],
  exports: [ATEMPO_SDK],
})
export class AtempoSdkModule {}
