import { createAttendanceDirectory } from '../application/attendance-directory'
import { createActivateVerifiedPerson } from '../application/activate-verified-person'
import { createAfterAuth } from '../application/after-auth'
import { createCreateCourse } from '../application/create-course'
import { createCreateOrganization } from '../application/create-organization'
import { createDeletePerson } from '../application/delete-person'
import { createEnrollPersonInCourse } from '../application/enroll-person-in-course'
import { createGetCourse } from '../application/get-course'
import { createGetNextScheduledSession } from '../application/get-next-scheduled-session'
import {
  createGetTeacherAttendanceContexts,
  createGetTeacherCourseContext,
} from '../application/get-teacher-attendance-contexts'
import { createListStudentCourses } from '../application/list-student-courses'
import { createListStudentPlannedSessions } from '../application/list-student-planned-sessions'
import { createGetOrganization } from '../application/get-organization'
import { createGetOrganizationDashboard } from '../application/get-organization-dashboard'
import { createGetPerson } from '../application/get-person'
import { createInvitePerson } from '../application/invite-person'
import { createListCoursePeople } from '../application/list-course-people'
import { createListCourseStudents } from '../application/list-course-students'
import { createListCourses } from '../application/list-courses'
import { createListPeople } from '../application/list-people'
import { createPatchOrganization } from '../application/patch-organization'
import { createPatchPerson } from '../application/patch-person'
import { createUnenrollPersonFromCourse } from '../application/unenroll-person-from-course'
import { createModifyCourse } from '../application/modify-course'
import { createRemoveCourse } from '../application/remove-course'
import { createPlanningCourses } from '../application/manage-planning-courses'
import { createScheduledSessions } from '../application/manage-scheduled-sessions'
import {
  createEnrollmentAssignedCourseCount,
  type AssignedCourseCount,
} from '../domain/assigned-course-count'
import type { CourseRepository } from '../domain/course-repository'
import { normalizeEmail } from '../domain/email'
import type { EnrollmentRepository } from '../domain/enrollment-repository'
import type { OperationalSessionRepository } from '../domain/operational-session-repository'
import type { TeacherSessionRepository } from '../domain/teacher-session-repository'
import { createAttendanceTime } from '../domain/attendance-time'
import { parseUuid } from '../domain/scalars'
import { AppError } from '../shared/app-error'
import type { OrganizationRepository } from '../domain/organization-repository'
import type { InMemoryPersonRepository } from '../infrastructure/in-memory-person-repository'
import type { InMemoryPlanningRepository } from '../infrastructure/in-memory-planning-repository'
import type { Person } from '../domain/person'
import { isStudent } from '../domain/roles'
import { err, ok, type Result } from '../shared/result'
import {
  createPostgresHealthClient,
  type FetchLike,
} from '../infrastructure/postgres-health-client'

type DirectoryInput = {
  persons: InMemoryPersonRepository
  courses: CourseRepository & EnrollmentRepository
  planning: InMemoryPlanningRepository
  operationalSessions: OperationalSessionRepository
  teacherSessionRepository: TeacherSessionRepository
  attendanceTimeZone?: string
  assignedCourseCount?: AssignedCourseCount
  fetch?: FetchLike
  healthTimeoutMs?: number
  readPostgresApiUrl?: () => string | undefined
}

export function createOrganizationRepository(
  persons: InMemoryPersonRepository,
): OrganizationRepository {
  return {
    findById: (organizationId) => persons.findOrganizationById(organizationId),
    findByTaxId: (taxId) => persons.findByTaxId(taxId),
    save: (organization) => persons.saveOrganization(organization),
  }
}

export function createDirectory(input: DirectoryInput) {
  const { persons, courses, planning, operationalSessions } = input
  const organizations = createOrganizationRepository(persons)
  const defaultCount =
    input.assignedCourseCount ?? createEnrollmentAssignedCourseCount(courses)
  const assignedCourseCount: AssignedCourseCount = {
    async countAssignedCourses(command) {
      return (
        (await defaultCount.countAssignedCourses(command)) +
        planning.countTeachingAssignments(command.personId)
      )
    },
  }
  const checkHealth = createPostgresHealthClient({
    fetch: input.fetch ?? globalThis.fetch.bind(globalThis),
    timeoutMs: input.healthTimeoutMs,
  })
  const afterAuth = createAfterAuth({
    readPostgresApiUrl:
      input.readPostgresApiUrl ?? (() => process.env.API_POSTGRESQL_URL),
    checkHealth,
    persons,
  })
  const activateVerifiedPerson = createActivateVerifiedPerson({
    readPostgresApiUrl:
      input.readPostgresApiUrl ?? (() => process.env.API_POSTGRESQL_URL),
    checkHealth,
    persons,
  })
  const directory = { organizations, persons, courses }
  const getAttendanceScope = createAttendanceDirectory({
    persons,
    organizations,
    planning,
  })
  const time = createAttendanceTime(input.attendanceTimeZone ?? 'UTC')

  async function freezeScheduledSession(command: {
    actorEmail: string
    sessionId: string
    today: string
  }): Promise<Result<number>> {
    const id = parseUuid(command.sessionId)
    if (!id.ok) return id
    const scope = await getAttendanceScope({
      actorEmail: command.actorEmail,
      role: 'teacher',
    })
    if (!scope.ok) return scope
    const target = scope.value.sessions.find(
      ({ session }) => session.id === id.value,
    )
    if (!target)
      return err(
        new AppError(
          'NOT_FOUND',
          'La sesión no existe.',
          undefined,
          'SESSION_NOT_FOUND',
        ),
      )
    if (target.session.date !== command.today)
      return err(
        new AppError(
          'CONFLICT',
          'La sesión no corresponde al día de hoy.',
          undefined,
          'SESSION_NOT_TODAY',
        ),
      )
    const interval = time.validateInterval(target.session)
    if (!interval.ok) return interval
    const stored = await input.teacherSessionRepository.findById(
      target.session.id,
    )
    if (!stored.ok) return stored
    if (stored.value !== null) {
      const session = stored.value.session
      if (
        session.courseId !== target.course.id ||
        Date.parse(session.startsAt) !==
          Date.parse(
            time.toDateTime(target.session.date, target.session.startsAt),
          ) ||
        Date.parse(session.endsAt) !==
          Date.parse(
            time.toDateTime(target.session.date, target.session.endsAt),
          ) ||
        session.room !== target.session.room
      )
        return err(
          new AppError(
            'CONFLICT',
            'La lista guardada no coincide con la planificación.',
          ),
        )
    }
    let version = target.session.version ?? 1
    if (
      target.session.attendanceFrozen &&
      stored.value === null &&
      input.teacherSessionRepository.cancelOpening
    ) {
      // Fence the old opening before publishing a new generation. This also
      // recovers when an administrative change fenced it but failed to save.
      const cancelled = await input.teacherSessionRepository.cancelOpening(
        target.session.id,
        version,
      )
      if (!cancelled.ok) return cancelled
      if (!cancelled.value)
        return err(new AppError('CONFLICT', 'La lista ya se ha guardado.'))
      version += 1
    }
    if (!target.session.attendanceFrozen || version !== target.session.version)
      planning.saveSessions([
        {
          ...target.session,
          version,
          attendanceFrozen: true,
        },
      ])
    return ok(version)
  }

  return {
    afterAuth,
    activateVerifiedPerson,
    hasDirectoryPerson: async ({ email }: { email: string }) =>
      ok((await persons.findByEmail(normalizeEmail(email))) !== null),
    getAttendanceScope,
    freezeScheduledSession,
    createOrganization: createCreateOrganization(directory),
    getOrganization: createGetOrganization({ organizations }),
    patchOrganization: createPatchOrganization({ organizations }),
    invitePerson: createInvitePerson(directory),
    listPeople: createListPeople(directory),
    getPerson: createGetPerson({ persons }),
    patchPerson: createPatchPerson({ persons, assignedCourseCount, planning }),
    deletePerson: createDeletePerson({
      persons,
      enrollments: courses,
      assignedCourseCount,
      planning,
    }),
    createCourse: createCreateCourse({ organizations, courses }),
    listCourses: createListCourses({ organizations, courses }),
    getCourse: createGetCourse({ courses }),
    modifyCourse: createModifyCourse({ courses }),
    removeCourse: createRemoveCourse({ courses }),
    enrollPersonInCourse: createEnrollPersonInCourse({
      persons,
      courses,
      enrollments: courses,
    }),
    unenrollPersonFromCourse: createUnenrollPersonFromCourse({
      courses,
      enrollments: courses,
    }),
    listCoursePeople: createListCoursePeople({
      persons,
      courses,
      enrollments: courses,
    }),
    listCourseStudents: createListCourseStudents({
      persons,
      courses,
      enrollments: courses,
    }),
    getNextScheduledSession: createGetNextScheduledSession({
      persons,
      planning,
    }),
    listStudentCourses: createListStudentCourses({ persons, planning }),
    listStudentPlannedSessions: createListStudentPlannedSessions({
      persons,
      planning,
    }),
    getTeacherAttendanceContexts: createGetTeacherAttendanceContexts({
      persons,
      planning,
    }),
    getTeacherCourseContext: createGetTeacherCourseContext({
      persons,
      planning,
    }),
    getOrganizationDashboard: createGetOrganizationDashboard({
      organizations,
      persons,
      planning,
      operationalSessions,
    }),
    ...createPlanningCourses({
      persons,
      planning,
      attendance: input.teacherSessionRepository,
    }),
    ...createScheduledSessions({
      persons,
      planning,
      attendance: input.teacherSessionRepository,
      time,
    }),
    // Alumnado del directorio: el roster de la pestaña Hoy y del historial sale de aquí.
    listRosterStudents: async (): Promise<Result<Person[]>> =>
      ok(persons.listAllPeople().filter((person) => isStudent(person.roles))),
  }
}
