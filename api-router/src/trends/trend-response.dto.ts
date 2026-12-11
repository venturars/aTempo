import { ApiProperty } from '@nestjs/swagger'

export class TrendPeriodDto {
  @ApiProperty({ example: '2026-09-01' })
  from!: string

  @ApiProperty({ example: '2026-11-30' })
  to!: string
}

export class TrendPatternDto {
  @ApiProperty()
  title!: string

  @ApiProperty()
  explanation!: string
}

export class TrendResponseDto {
  @ApiProperty({ type: TrendPeriodDto })
  period!: TrendPeriodDto

  @ApiProperty({ type: TrendPatternDto, isArray: true })
  patterns!: TrendPatternDto[]
}
