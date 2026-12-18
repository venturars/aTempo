import { Global, Module } from '@nestjs/common'
import { createPostgresAdminDirectoryStore, createSdk } from 'atempo-sdk'
import { readGroqConfig } from '../config/groq.config'
import {
  isProductionPersistence,
  requireProductionEnvironment,
} from '../config/persistence.config'
import { ATEMPO_SDK } from './atempo-sdk.token'
import { createDemoClassNoticeRepository } from './demo-class-notice-repository'
import { createDemoTeacherSessionRepository } from './demo-teacher-session-repository'

export function createDemoAttendanceSdk() {
  return createSdk({
    persistence: 'development',
    teacherSessionRepository: createDemoTeacherSessionRepository(),
    classNoticeRepository: createDemoClassNoticeRepository(),
  })
}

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
        const isLocalDemo =
          !production &&
          process.env.API_MOCK === 'true' &&
          (process.env.ATEMPO_PERSISTENCE ?? 'development') === 'development'
        const useMemoryDirectory =
          !production &&
          (isLocalDemo || process.env.NODE_ENV === 'test') &&
          !readToken()?.trim()
        const adminState = useMemoryDirectory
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
