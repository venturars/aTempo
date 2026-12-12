import { Global, Module } from '@nestjs/common'
import { createPostgresAdminDirectoryStore, createSdk } from 'atempo-sdk'
import { readGroqConfig } from '../config/groq.config'
import { ATEMPO_SDK } from './atempo-sdk.token'

@Global()
@Module({
  providers: [
    {
      provide: ATEMPO_SDK,
      useFactory: () => {
        const readApiUrl = () => process.env.API_POSTGRESQL_URL
        const readToken = () => process.env.ATEMPO_ADMIN_STATE_TOKEN
        const adminState =
          process.env.NODE_ENV === 'test' && !readToken()
            ? undefined
            : createPostgresAdminDirectoryStore({ readApiUrl, readToken })
        return createSdk({ readGroqConfig, adminState })
      },
    },
  ],
  exports: [ATEMPO_SDK],
})
export class AtempoSdkModule {}
