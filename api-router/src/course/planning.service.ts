import { Inject, Injectable } from '@nestjs/common'
import type { Request } from 'express'
import type { PlanningCourse, ScheduledSession, Sdk } from 'atempo-sdk'
import { AuthService } from '../auth/auth.service'
import { directoryAuthorization } from '../auth/directory-authorization'
import { getVerifiedActorEmail } from '../auth/verified-actor'
import { unwrapSdk } from '../contract/map-app-error'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import type {
  PatchPlanningCourseDto,
  PatchScheduledSessionDto,
  PlanningCourseDto,
  PlanningCourseResponseDto,
  ScheduledSessionBatchDto,
  ScheduledSessionBatchResponseDto,
  ScheduledSessionDto,
  ScheduledSessionResponseDto,
} from './planning.dto'

type Credentials = Pick<Request, 'headers'>

@Injectable()
export class PlanningService {
  constructor(
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
    private readonly auth: AuthService,
  ) {}

  async listCourses(
    organizationId: string,
    request: Credentials,
  ): Promise<PlanningCourseResponseDto[]> {
    const actorEmail = await this.actorEmail(request)
    return unwrapSdk(
      await this.sdk.listPlanningCourses({ organizationId, actorEmail }),
    ).map(toCourseJson)
  }

  async getCourse(
    organizationId: string,
    courseId: string,
    request: Credentials,
  ): Promise<PlanningCourseResponseDto> {
    const actorEmail = await this.actorEmail(request)
    return toCourseJson(
      unwrapSdk(
        await this.sdk.getPlanningCourse({
          organizationId,
          courseId,
          actorEmail,
        }),
      ),
    )
  }

  async createCourse(
    organizationId: string,
    body: PlanningCourseDto,
    request: Credentials,
    idempotencyKey?: string,
  ): Promise<PlanningCourseResponseDto> {
    const actorEmail = await this.actorEmail(request)
    return toCourseJson(
      unwrapSdk(
        await this.sdk.createPlanningCourse({
          organizationId,
          actorEmail,
          idempotencyKey,
          name: body.name,
          teacherId: body.teacher_id,
          teacherIds: body.teacher_ids,
          studentIds: body.student_ids,
        }),
      ),
    )
  }

  async patchCourse(
    organizationId: string,
    courseId: string,
    body: PatchPlanningCourseDto,
    request: Credentials,
  ): Promise<PlanningCourseResponseDto> {
    const actorEmail = await this.actorEmail(request)
    return toCourseJson(
      unwrapSdk(
        await this.sdk.modifyPlanningCourse({
          organizationId,
          courseId,
          actorEmail,
          version: body.version,
          name: body.name,
          teacherId: body.teacher_id,
          teacherIds: body.teacher_ids,
          studentIds: body.student_ids,
        }),
      ),
    )
  }

  async removeCourse(
    organizationId: string,
    courseId: string,
    request: Credentials,
  ): Promise<void> {
    const actorEmail = await this.actorEmail(request)
    unwrapSdk(
      await this.sdk.removePlanningCourse({
        organizationId,
        courseId,
        actorEmail,
      }),
    )
  }

  async listSessions(
    organizationId: string,
    courseId: string,
    request: Credentials,
  ): Promise<ScheduledSessionResponseDto[]> {
    const actorEmail = await this.actorEmail(request)
    return unwrapSdk(
      await this.sdk.listScheduledSessions({
        organizationId,
        courseId,
        actorEmail,
      }),
    ).map(toSessionJson)
  }

  async createSession(
    organizationId: string,
    courseId: string,
    body: ScheduledSessionDto,
    request: Credentials,
  ): Promise<ScheduledSessionResponseDto> {
    const actorEmail = await this.actorEmail(request)
    return toSessionJson(
      unwrapSdk(
        await this.sdk.createScheduledSession({
          organizationId,
          courseId,
          actorEmail,
          date: body.date,
          ...sessionFields(body),
        }),
      ),
    )
  }

  async patchSession(
    organizationId: string,
    courseId: string,
    sessionId: string,
    body: PatchScheduledSessionDto,
    request: Credentials,
  ): Promise<ScheduledSessionResponseDto> {
    const actorEmail = await this.actorEmail(request)
    return toSessionJson(
      unwrapSdk(
        await this.sdk.modifyScheduledSession({
          organizationId,
          courseId,
          sessionId,
          actorEmail,
          date: body.date,
          version: body.version,
          ...sessionFields(body),
        }),
      ),
    )
  }

  async removeSession(
    organizationId: string,
    courseId: string,
    sessionId: string,
    request: Credentials,
  ): Promise<void> {
    const actorEmail = await this.actorEmail(request)
    unwrapSdk(
      await this.sdk.removeScheduledSession({
        organizationId,
        courseId,
        sessionId,
        actorEmail,
      }),
    )
  }

  async createSessionBatch(
    organizationId: string,
    courseId: string,
    body: ScheduledSessionBatchDto,
    request: Credentials,
  ): Promise<ScheduledSessionBatchResponseDto> {
    const actorEmail = await this.actorEmail(request)
    const result = unwrapSdk(
      await this.sdk.createScheduledSessionBatch({
        organizationId,
        courseId,
        actorEmail,
        dates: body.dates,
        ...sessionFields(body),
      }),
    )
    return {
      sessions: result.sessions.map(toSessionJson),
      candidate_count: result.candidateCount,
      skipped_count: result.skippedCount,
    }
  }

  private async actorEmail(request: Credentials): Promise<string> {
    const verifiedEmail = getVerifiedActorEmail(request)
    if (verifiedEmail !== undefined) return verifiedEmail
    const { email } = await this.auth.verifyAccessToken(
      directoryAuthorization(request),
    )
    return email
  }
}

function sessionFields(
  body: Pick<ScheduledSessionDto, 'starts_at' | 'ends_at' | 'room'>,
) {
  return { startsAt: body.starts_at, endsAt: body.ends_at, room: body.room }
}

function toCourseJson(course: PlanningCourse): PlanningCourseResponseDto {
  return {
    id: course.id,
    organization_id: course.organizationId,
    name: course.name,
    teacher_id: course.teacherId,
    ...(course.teacherIds ? { teacher_ids: [...course.teacherIds] } : {}),
    student_ids: [...course.studentIds],
    version: course.version,
  }
}

function toSessionJson(session: ScheduledSession): ScheduledSessionResponseDto {
  return {
    id: session.id,
    organization_id: session.organizationId,
    course_id: session.courseId,
    date: session.date,
    starts_at: session.startsAt,
    ends_at: session.endsAt,
    room: session.room,
    version: session.version,
  }
}
