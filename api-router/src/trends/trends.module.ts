import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { TrendsController } from './trends.controller'
import { TrendsService } from './trends.service'

@Module({
  imports: [AuthModule],
  controllers: [TrendsController],
  providers: [TrendsService],
})
export class TrendsModule {}
