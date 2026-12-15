import { Inject, Injectable } from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import { unwrapSdk } from '../contract/map-app-error'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { TrendRequestDto } from './trend-request.dto'
import { TrendResponseDto } from './trend-response.dto'

@Injectable()
export class TrendsService {
  constructor(@Inject(ATEMPO_SDK) private readonly sdk: Sdk) {}

  async detect(body: TrendRequestDto): Promise<TrendResponseDto> {
    return unwrapSdk(await this.sdk.detectAttendanceTrends(body))
  }
}
