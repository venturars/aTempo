import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { CheckInsController } from './check-ins.controller'
import { CoursesController } from './courses.controller'
import { MockApiService } from './mock-api.service'
import { SessionsController } from './sessions.controller'

@Module({
  imports: [AuthModule],
  controllers: [SessionsController, CoursesController, CheckInsController],
  providers: [MockApiService],
})
export class MockApiModule {}
