import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { AtempoSdkModule } from '../shared/atempo-sdk.module'
import { CheckInsController } from './check-ins.controller'
import { CoursesController } from './courses.controller'
import { MockApiService } from './mock-api.service'
import { SessionsController } from './sessions.controller'

@Module({
  // MockApiService recibe la SDK inyectada; la prueba e2e carga este módulo sin AppModule.
  imports: [AtempoSdkModule, AuthModule],
  controllers: [SessionsController, CoursesController, CheckInsController],
  providers: [MockApiService],
})
export class MockApiModule {}
