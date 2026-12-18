import { isDeepStrictEqual } from 'node:util'
import type {
  AdminDirectoryChanges,
  AdminDirectoryEnrollment,
  AdminDirectoryState,
} from '../domain/admin-directory-state'
import type { PlanningCourse, ScheduledSessionRecord } from '../domain/planning'
import type { Uuid } from '../domain/scalars'

function byId<T extends { id: Uuid }>(record: T): Uuid {
  return record.id
}

function byEnrollment({
  courseId,
  personId,
}: AdminDirectoryEnrollment): string {
  return JSON.stringify([courseId, personId])
}

function compareRows<T>(
  before: readonly T[] | undefined,
  after: readonly T[],
  key: (record: T) => string,
) {
  const previous = new Map(
    (before ?? []).map((record) => [key(record), record]),
  )
  const upserts: T[] = []
  for (const record of after) {
    const recordKey = key(record)
    if (
      !isDeepStrictEqual(previous.get(recordKey), record, {
        skipPrototype: true,
      })
    ) {
      upserts.push(record)
    }
    previous.delete(recordKey)
  }
  return { upserts, deleted: [...previous.values()] }
}

function findChangedPlanningCourses(
  before: readonly PlanningCourse[] | undefined,
  upserts: readonly PlanningCourse[],
  students: readonly { organizationId: Uuid; personId: Uuid }[],
): PlanningCourse[] {
  if (!students.length) return [...upserts]
  const previous = new Map((before ?? []).map((course) => [course.id, course]))
  return upserts.filter((course) => {
    const old = previous.get(course.id)
    if (!old) return true

    const studentIds = old.studentIds.filter(
      (id) =>
        !students.some(
          ({ organizationId, personId }) =>
            organizationId === old.organizationId && personId === id,
        ),
    )
    if (studentIds.length === old.studentIds.length) return true
    // PostgreSQL applies the same removal and version increment by parent.
    return !isDeepStrictEqual(
      course,
      { ...old, studentIds, version: (old.version ?? 1) + 1 },
      { skipPrototype: true },
    )
  })
}

function compactSessions(
  sessions: ScheduledSessionRecord[],
): AdminDirectoryChanges['sessionBatch'] {
  if (sessions.length < 2) return undefined
  if (sessions.some((session) => session.attendanceFrozen !== undefined))
    return undefined

  const { courseId, organizationId, startsAt, endsAt, room, version } =
    sessions[0]!
  const shared = { courseId, organizationId, startsAt, endsAt, room, version }
  if (
    !sessions.every(
      (session) =>
        session.courseId === courseId &&
        session.organizationId === organizationId &&
        session.startsAt === startsAt &&
        session.endsAt === endsAt &&
        session.room === room &&
        session.version === version,
    )
  )
    return undefined

  return { ...shared, sessions: sessions.map(({ date, id }) => ({ date, id })) }
}

function nonempty<T>(list: T[]): T[] | undefined {
  return list.length ? list : undefined
}

function hasLists(lists: Record<string, unknown>): boolean {
  return Object.values(lists).some((value) => value !== undefined)
}

export function calculateDirectoryChanges(
  before: AdminDirectoryState | null,
  after: AdminDirectoryState,
): AdminDirectoryChanges {
  const organizations = compareRows(
    before?.organizations,
    after.organizations,
    byId,
  )
  const people = compareRows(before?.people, after.people, byId)
  const courses = compareRows(before?.courses, after.courses, byId)
  const enrollments = compareRows(
    before?.enrollments,
    after.enrollments,
    byEnrollment,
  )
  const planningCourses = compareRows(
    before?.planningCourses,
    after.planningCourses,
    byId,
  )
  const sessions = compareRows(before?.sessions, after.sessions, byId)
  const receipts = compareRows(
    before?.planningCourseReceipts,
    after.planningCourseReceipts ?? [],
    ({ organizationId, actorId, key }) =>
      JSON.stringify([organizationId, actorId, key]),
  )

  const deletedPeople = new Set(people.deleted.map(byId))
  const deletedCourses = new Set(courses.deleted.map(byId))
  const deletedPlanningCourses = new Set(planningCourses.deleted.map(byId))
  const removedStudents = people.deleted.map(
    ({ id: personId, organizationId }) => ({
      personId,
      organizationId,
    }),
  )
  const sessionBatch = compactSessions(sessions.upserts)
  const upserts: NonNullable<AdminDirectoryChanges['upserts']> = {
    organizations: nonempty(organizations.upserts),
    people: nonempty(people.upserts),
    courses: nonempty(courses.upserts),
    enrollments: nonempty(enrollments.upserts),
    planningCourses: nonempty(
      findChangedPlanningCourses(
        before?.planningCourses,
        planningCourses.upserts,
        removedStudents,
      ),
    ),
    sessions: sessionBatch ? undefined : nonempty(sessions.upserts),
    planningCourseReceipts: nonempty(receipts.upserts),
  }
  const deletes = {
    organizations: nonempty(organizations.deleted.map(byId)),
    people: nonempty([...deletedPeople]),
    courses: nonempty([...deletedCourses]),
    enrollments: nonempty(
      enrollments.deleted.filter(
        ({ personId, courseId }) =>
          !deletedPeople.has(personId) && !deletedCourses.has(courseId),
      ),
    ),
    planningCourses: nonempty([...deletedPlanningCourses]),
    sessions: nonempty(
      sessions.deleted
        .filter(({ courseId }) => !deletedPlanningCourses.has(courseId))
        .map(byId),
    ),
  }
  const deleteByParent = {
    enrollmentsByCourse: deletes.courses,
    enrollmentsByPerson: deletes.people,
    sessionsByCourse: deletes.planningCourses,
    planningStudents: nonempty(removedStudents),
  }

  return {
    ...(hasLists(upserts) && { upserts }),
    ...(hasLists(deletes) && { deletes }),
    ...(hasLists(deleteByParent) && { deleteByParent }),
    ...(sessionBatch && { sessionBatch }),
  }
}
