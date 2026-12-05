import {
  AttendanceTrends,
  parseTrendInput,
  periodOf,
} from '../domain/attendance-trends'
import { TrendsDetector } from '../domain/trends-detector'
import { err, ok, Result } from '../shared/result'

export type DetectAttendanceTrendsInput = unknown

export type DetectAttendanceTrendsDeps = {
  detector: TrendsDetector
}

export function createDetectAttendanceTrends(deps: DetectAttendanceTrendsDeps) {
  return async function detectAttendanceTrends(
    input: DetectAttendanceTrendsInput,
  ): Promise<Result<AttendanceTrends>> {
    const parsed = parseTrendInput(input)
    if (!parsed.ok) return err(parsed.error)

    const patterns = await deps.detector(parsed.value)
    if (!patterns.ok) return err(patterns.error)

    return ok({
      period: periodOf(parsed.value.records),
      patterns: patterns.value,
    })
  }
}
