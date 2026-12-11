import { createAfterAuth } from '../application/after-auth'
import { createCreateCourse } from '../application/create-course'
import { createCreateScheduledSession } from '../application/create-scheduled-session'
import { createCreateScheduledSessionBatch } from '../application/create-scheduled-session-batch'
import { createListScheduledSessions } from '../application/list-scheduled-sessions'
import { createModifyScheduledSession } from '../application/modify-scheduled-session'
import { createRemoveScheduledSession } from '../application/remove-scheduled-session'
import { createCreateOrganization } from '../application/create-organization'
import { createDetectAttendanceTrends } from '../application/detect-attendance-trends'
import { createDeletePerson } from '../application/delete-person'
import { createEnrollPersonInCourse } from '../application/enroll-person-in-course'
import { createGetCourse } from '../application/get-course'
import { createGetOrganization } from '../application/get-organization'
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
import { createTeacherSessions } from '../application/teacher-sessions'
import {
  createEnrollmentAssignedCourseCount,
  type AssignedCourseCount,
} from '../domain/assigned-course-count'
import type { CourseRepository } from '../domain/course-repository'
import { normalizeEmail } from '../domain/email'
import type { EnrollmentRepository } from '../domain/enrollment-repository'
import { OrganizationRepository } from '../domain/organization-repository'
import type { ScheduledSessionRepository } from '../domain/scheduled-session-repository'
import type { TeacherSessionRepository } from '../domain/teacher-session-repository'
import {
  createGroqTrendsClient,
  GroqConfig,
  GroqFetch,
} from '../infrastructure/groq-trends-client'
import { registerArrival } from '../domain/arrival'
import {
  correctAttendance,
  validateAttendanceCorrection,
} from '../domain/attendance-correction'
import { createPendingRecord } from '../domain/attendance-record'
import { getCheckInCode, validateCheckInCode } from '../domain/check-in-code'
import { closeSession, openSession } from '../domain/class-session'
import {
  findDemoWebProfile,
  findWebProfile,
  getNewAccountWebProfile,
} from '../domain/web-profile'
import { InMemoryCourseRepository } from '../infrastructure/in-memory-course-repository'
import { InMemoryPersonRepository } from '../infrastructure/in-memory-person-repository'
import {
  createPostgresHealthClient,
  FetchLike,
} from '../infrastructure/postgres-health-client'
import {
  createSqliteTeacherSessionClient,
  type TeacherSessionFetch,
} from '../infrastructure/sqlite-teacher-session-client'

export type CreateSdkInput = {
  fetch?: FetchLike
  readPostgresApiUrl?: () => string | undefined
  persons?: InMemoryPersonRepository
  healthTimeoutMs?: number
  courses?: CourseRepository & EnrollmentRepository & ScheduledSessionRepository
  assignedCourseCount?: AssignedCourseCount
  groqFetch?: GroqFetch
  readGroqConfig?: () => GroqConfig
  groqTimeoutMs?: number
  teacherSessionRepository?: TeacherSessionRepository
  sqliteFetch?: TeacherSessionFetch
  readSqliteApiUrl?: () => string | undefined
}

export function createSdk(input: CreateSdkInput = {}) {
  const persons = input.persons ?? new InMemoryPersonRepository()
  const organizations: OrganizationRepository = {
    findById: (organizationId) => persons.findOrganizationById(organizationId),
    findByTaxId: (taxId) => persons.findByTaxId(taxId),
    save: (organization) => persons.saveOrganization(organization),
  }
  const courses = input.courses ?? new InMemoryCourseRepository()
  const assignedCourseCount =
    input.assignedCourseCount ?? createEnrollmentAssignedCourseCount(courses)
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
  const detectAttendanceTrends = createDetectAttendanceTrends({
    detector: createGroqTrendsClient({
      fetch: input.groqFetch ?? globalThis.fetch.bind(globalThis),
      readConfig:
        input.readGroqConfig ??
        (() => ({ apiKey: undefined, model: undefined })),
      timeoutMs: input.groqTimeoutMs,
    }),
  })
  const directory = { organizations, persons, courses }
  const teacherSessions = createTeacherSessions(
    input.teacherSessionRepository ??
      createSqliteTeacherSessionClient({
        fetch: input.sqliteFetch ?? globalThis.fetch.bind(globalThis),
        readApiUrl:
          input.readSqliteApiUrl ?? (() => process.env.API_SQLITE_URL),
      }),
  )

  // Las reglas de roles y matrículas consultan los mismos datos antes de guardar.
  let previousDirectoryWrite: Promise<unknown> = Promise.resolve()
  function orderDirectoryWrite<TInput, TOutput>(
    write: (input: TInput) => Promise<TOutput>,
  ): (input: TInput) => Promise<TOutput> {
    return (input) => {
      const currentWrite = previousDirectoryWrite.then(() => write(input))
      previousDirectoryWrite = currentWrite.catch(() => undefined)
      return currentWrite
    }
  }

  return {
    afterAuth,
    detectAttendanceTrends,
    teacherSessions,
    persons,
    normalizeEmail,
    findDemoWebProfile,
    findWebProfile,
    getNewAccountWebProfile,
    createOrganization: createCreateOrganization(directory),
    getOrganization: createGetOrganization({ organizations }),
    patchOrganization: createPatchOrganization({ organizations }),
    invitePerson: createInvitePerson(directory),
    listPeople: createListPeople(directory),
    getPerson: createGetPerson({ persons }),
    patchPerson: orderDirectoryWrite(
      createPatchPerson({ persons, assignedCourseCount }),
    ),
    deletePerson: orderDirectoryWrite(
      createDeletePerson({
        persons,
        enrollments: courses,
        assignedCourseCount,
      }),
    ),
    createCourse: orderDirectoryWrite(createCreateCourse(directory)),
    listCourses: createListCourses({ organizations, courses }),
    getCourse: createGetCourse({ courses }),
    modifyCourse: orderDirectoryWrite(createModifyCourse({ courses, persons })),
    removeCourse: orderDirectoryWrite(createRemoveCourse({ courses })),
    enrollPersonInCourse: orderDirectoryWrite(
      createEnrollPersonInCourse({
        persons,
        courses,
        enrollments: courses,
      }),
    ),
    unenrollPersonFromCourse: orderDirectoryWrite(
      createUnenrollPersonFromCourse({
        courses,
        enrollments: courses,
      }),
    ),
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
    listScheduledSessions: createListScheduledSessions(courses),
    createScheduledSession: createCreateScheduledSession(courses),
    createScheduledSessionBatch: createCreateScheduledSessionBatch(courses),
    modifyScheduledSession: createModifyScheduledSession(courses),
    removeScheduledSession: createRemoveScheduledSession(courses),
    // Reglas de sesión y asistencia: funciones puras sin estado.
    openSession,
    closeSession,
    getCheckInCode,
    validateCheckInCode,
    registerArrival,
    validateAttendanceCorrection,
    correctAttendance,
    createPendingRecord,
  }
}

export type Sdk = ReturnType<typeof createSdk>
