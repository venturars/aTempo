import { Inject, Injectable } from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import { unwrapSdk } from '../contract/map-app-error'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import {
  CreateScheduledSessionBatchDto,
  ScheduledSessionDto,
  toScheduledSessionBatchJson,
  toScheduledSessionJson,
} from './scheduled-session.dto'

function toSessionDetails({
  start_time,
  end_time,
  room,
}: ScheduledSessionDto | CreateScheduledSessionBatchDto) {
  return { startTime: start_time, endTime: end_time, room }
}

@Injectable()
export class ScheduledSessionService {
  constructor(@Inject(ATEMPO_SDK) private readonly sdk: Sdk) {}

  async list(organizationId: string, courseId: string) {
    return unwrapSdk(
      await this.sdk.listScheduledSessions({ organizationId, courseId }),
    ).map(toScheduledSessionJson)
  }

  async create(
    organizationId: string,
    courseId: string,
    body: ScheduledSessionDto,
  ) {
    return toScheduledSessionJson(
      unwrapSdk(
        await this.sdk.createScheduledSession({
          organizationId,
          courseId,
          date: body.date,
          ...toSessionDetails(body),
        }),
      ),
    )
  }

  async createBatch(
    organizationId: string,
    courseId: string,
    body: CreateScheduledSessionBatchDto,
  ) {
    return toScheduledSessionBatchJson(
      unwrapSdk(
        await this.sdk.createScheduledSessionBatch({
          organizationId,
          courseId,
          dates: body.dates,
          ...toSessionDetails(body),
        }),
      ),
    )
  }

  async modify(
    organizationId: string,
    courseId: string,
    sessionId: string,
    body: ScheduledSessionDto,
  ) {
    return toScheduledSessionJson(
      unwrapSdk(
        await this.sdk.modifyScheduledSession({
          organizationId,
          courseId,
          sessionId,
          date: body.date,
          ...toSessionDetails(body),
        }),
      ),
    )
  }

  async remove(
    organizationId: string,
    courseId: string,
    sessionId: string,
  ): Promise<void> {
    unwrapSdk(
      await this.sdk.removeScheduledSession({
        organizationId,
        courseId,
        sessionId,
      }),
    )
  }
}
