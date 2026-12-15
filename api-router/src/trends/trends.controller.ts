import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger'
import { SessionGuard } from '../auth/session.guard'
import { BearerGuard } from '../shared/bearer.guard'
import { TrendRequestDto } from './trend-request.dto'
import { TrendResponseDto } from './trend-response.dto'
import { TrendsService } from './trends.service'

@ApiTags('trends')
@ApiBearerAuth()
@UseGuards(BearerGuard, SessionGuard)
@Controller('trends')
export class TrendsController {
  constructor(private readonly trends: TrendsService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TrendResponseDto })
  detect(@Body() body: TrendRequestDto): Promise<TrendResponseDto> {
    return this.trends.detect(body)
  }
}
