import {
  connectionFailure,
  type ApiCourse,
  type ApiCourseWrite,
  type ApiResult,
  type ApiScheduledSession,
  type SchedulingApi
} from './adminApi'
import type {
  AdminData,
  ClassSession,
  Course,
  CreateCourseInput,
  CreateSessionInput,
  MutationResult
} from './adminStore'

export function toScheduledSession(session: ApiScheduledSession): ClassSession {
  return {
    id: session.id,
    organizationId: session.organization_id,
    courseId: session.course_id,
    date: session.date,
    startsAt: session.start_time,
    endsAt: session.end_time,
    room: session.room,
    state: 'scheduled'
  }
}

export function toCourse(course: ApiCourse, teacherIds: string[], studentIds: string[]): Course {
  return {
    id: course.id,
    organizationId: course.organization_id,
    name: course.name,
    teacherId: teacherIds[0] ?? '',
    teacherIds,
    studentIds,
    details: {
      acronym: course.acronym,
      startAt: course.start_at,
      endAt: course.end_at,
      contractAddress: course.contract_address
    }
  }
}

export function toCourseFields(input: CreateCourseInput): MutationResult<ApiCourseWrite> {
  const { details } = input
  if (!details) return { ok: false, error: 'errors.courseDetails' }
  const acronym = details.acronym.trim()
  const contractAddress = details.contractAddress.trim()
  if (!acronym) return { ok: false, error: 'errors.courseAcronym' }
  const start = new Date(details.startAt)
  const end = new Date(details.endAt)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    return { ok: false, error: 'errors.courseDates' }
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(contractAddress)) {
    return { ok: false, error: 'errors.courseContract' }
  }
  return {
    ok: true,
    value: {
      name: input.name,
      acronym,
      start_at: start.toISOString(),
      end_at: end.toISOString(),
      contract_address: contractAddress,
      person_ids: [...(input.teacherId === '' ? [] : [input.teacherId]), ...input.studentIds]
    }
  }
}

export function toSessionFields(input: Omit<CreateSessionInput, 'date' | 'courseId'>) {
  return { start_time: input.startsAt, end_time: input.endsAt, room: input.room }
}

export async function loadScheduling(
  api: SchedulingApi,
  organizationId: string
): Promise<ApiResult<Pick<AdminData, 'courses' | 'sessions'>>> {
  const courses = await api.listCourses(organizationId)
  if (!courses.ok) return courses
  if (
    !Array.isArray(courses.value) ||
    courses.value.some((entry) => entry.organization_id !== organizationId)
  )
    return connectionFailure
  const results = await Promise.all(
    courses.value.map(async (course) => {
      const [enrollment, sessions] = await Promise.all([
        api.listEnrollment(organizationId, course.id),
        api.listSessions(organizationId, course.id)
      ])
      return { course, enrollment, sessions }
    })
  )
  const value: Pick<AdminData, 'courses' | 'sessions'> = { courses: [], sessions: [] }
  for (const { course, enrollment, sessions } of results) {
    if (!enrollment.ok) return enrollment
    if (!sessions.ok) return sessions
    if (
      !Array.isArray(enrollment.value) ||
      !Array.isArray(sessions.value) ||
      enrollment.value.some((person) => person.organization_id !== organizationId) ||
      sessions.value.some(
        (session) => session.organization_id !== organizationId || session.course_id !== course.id
      )
    )
      return connectionFailure
    const teachers = enrollment.value.filter((person) => person.roles.includes('teacher'))
    const students = enrollment.value.filter((person) => person.roles.includes('student'))
    value.courses.push(
      toCourse(
        course,
        teachers.map((person) => person.id),
        students.map((person) => person.id)
      )
    )
    value.sessions.push(...sessions.value.map(toScheduledSession))
  }
  return { ok: true, value }
}
