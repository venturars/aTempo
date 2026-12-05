import { Global, Module } from '@nestjs/common'
import { createSdk } from 'atempo-sdk'
import { readGroqConfig } from '../config/groq.config'
import { ATEMPO_SDK } from './atempo-sdk.token'

@Global()
@Module({
  providers: [
    {
      provide: ATEMPO_SDK,
      useFactory: () => createSdk({ readGroqConfig }),
    },
  ],
  exports: [ATEMPO_SDK],
})
export class AtempoSdkModule {}
