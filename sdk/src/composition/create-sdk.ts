import { randomBytes, randomUUID } from 'node:crypto'
import { createCheckAuthenticatedEmail } from '../application/after-auth'
import { createDetectAttendanceTrends } from '../application/detect-attendance-trends'
import { createListCourseNotices } from '../application/list-course-notices'
import { createListStudentNotices } from '../application/list-student-notices'
import {
  createPersonInvitationDeliveryProjection,
  createPersonInvitations,
} from '../application/person-invitations'
import { createSubmitNotice } from '../application/submit-notice'
import { createTeacherSessions } from '../application/teacher-sessions'
import type { AssignedCourseCount } from '../domain/assigned-course-count'
import type { ClassNoticeRepository } from '../domain/class-notice-repository'
import type { CourseRepository } from '../domain/course-repository'
import { normalizeEmail } from '../domain/email'
import type { EnrollmentRepository } from '../domain/enrollment-repository'
import type { OperationalSessionRepository } from '../domain/operational-session-repository'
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
  type FetchLike,
} from '../infrastructure/postgres-health-client'
import { createSqliteNoticeClient } from '../infrastructure/sqlite-notice-client'
import { createSqliteOperationalSessionClient } from '../infrastructure/sqlite-operational-session-client'
import {
  createSqliteTeacherSessionClient,
  type TeacherSessionFetch,
} from '../infrastructure/sqlite-teacher-session-client'
import type {
  AdminDirectoryState,
  AdminDirectoryStore,
} from '../domain/admin-directory-state'
import { createAdminDirectoryRunner } from '../application/admin-directory-runner'
import { InMemoryPlanningRepository } from '../infrastructure/in-memory-planning-repository'
import { AppError } from '../shared/app-error'
import { err, type Result } from '../shared/result'
import {
  createDirectory,
  createOrganizationRepository,
} from './create-directory'
import {
  assertProductionPersistence,
  readPersistenceMode,
  type PersistenceMode,
} from './persistence-mode'

export type CreateSdkInput = {
  fetch?: FetchLike
  readPostgresApiUrl?: () => string | undefined
  persons?: InMemoryPersonRepository
  healthTimeoutMs?: number
  courses?: CourseRepository & EnrollmentRepository
  assignedCourseCount?: AssignedCourseCount
  groqFetch?: GroqFetch
  readGroqConfig?: () => GroqConfig
  groqTimeoutMs?: number
  adminState?: AdminDirectoryStore
  teacherSessionRepository?: TeacherSessionRepository
  sqliteFetch?: TeacherSessionFetch
  readSqliteApiUrl?: () => string | undefined
  persistence?: PersistenceMode
  classNoticeRepository?: ClassNoticeRepository
  operationalSessions?: OperationalSessionRepository
  readSqliteServiceToken?: () => string | undefined
  invitationClock?: () => number
  invitationTokenGenerator?: () => string
}

async function unavailableInvitationCommand(): Promise<Result<never>> {
  return err(
    new AppError(
      'CONFIGURATION',
      'La invitación requiere el directorio persistente.',
    ),
  )
}

const unavailableInvitations: ReturnType<typeof createPersonInvitations> = {
  issuePersonInvitation: unavailableInvitationCommand,
  reissuePersonInvitation: unavailableInvitationCommand,
  completePersonInvitationDelivery: unavailableInvitationCommand,
  redeemPersonInvitation: unavailableInvitationCommand,
}

const unavailableLegacyInvitation: ReturnType<
  typeof createDirectory
>['invitePerson'] = async () =>
  err(
    new AppError(
      'CONFIGURATION',
      'La preparación de invitaciones solo está disponible en modo demo.',
    ),
  )

export function createSdk(input: CreateSdkInput = {}) {
  const persistence = input.persistence ?? readPersistenceMode()
  if (persistence === 'production') assertProductionPersistence(input)
  const persons = input.persons ?? new InMemoryPersonRepository()
  const sqliteFetch = input.sqliteFetch ?? globalThis.fetch.bind(globalThis)
  const readSqliteApiUrl =
    input.readSqliteApiUrl ?? (() => process.env.API_SQLITE_URL)
  const operationalSessions =
    input.operationalSessions ??
    createSqliteOperationalSessionClient({
      fetch: sqliteFetch,
      readApiUrl: readSqliteApiUrl,
      readServiceToken:
        input.readSqliteServiceToken ??
        (() => process.env.ATEMPO_SQLITE_SERVICE_TOKEN),
    })
  const directory = input.adminState
    ? createPersistentDirectory(
        { ...input, operationalSessions },
        input.adminState,
      )
    : {
        ...createDirectory({
          ...input,
          operationalSessions,
          persons,
          courses: input.courses ?? new InMemoryCourseRepository(),
          planning: new InMemoryPlanningRepository(),
        }),
        ...unavailableInvitations,
      }
  const detectAttendanceTrends = createDetectAttendanceTrends({
    detector: createGroqTrendsClient({
      fetch: input.groqFetch ?? globalThis.fetch.bind(globalThis),
      readConfig:
        input.readGroqConfig ??
        (() => ({ apiKey: undefined, model: undefined })),
      timeoutMs: input.groqTimeoutMs,
    }),
  })
  const teacherSessions = createTeacherSessions(
    input.teacherSessionRepository ??
      createSqliteTeacherSessionClient({
        fetch: sqliteFetch,
        readApiUrl: readSqliteApiUrl,
      }),
  )
  const notices =
    input.classNoticeRepository ??
    createSqliteNoticeClient({
      fetch: sqliteFetch,
      readApiUrl: readSqliteApiUrl,
      readServiceToken:
        input.readSqliteServiceToken ??
        (() => process.env.ATEMPO_SQLITE_SERVICE_TOKEN),
    })

  return {
    ...directory,
    getAuthenticatedEmail: createCheckAuthenticatedEmail({
      readPostgresApiUrl:
        input.readPostgresApiUrl ?? (() => process.env.API_POSTGRESQL_URL),
      checkHealth: createPostgresHealthClient({
        fetch: input.fetch ?? globalThis.fetch.bind(globalThis),
        timeoutMs: input.healthTimeoutMs,
      }),
    }),
    usesPersistentDirectory: input.adminState !== undefined,
    detectAttendanceTrends,
    teacherSessions,
    submitNotice: createSubmitNotice({
      notices,
      allowWeekendClasses: input.adminState !== undefined,
    }),
    listCourseNotices: createListCourseNotices({ notices }),
    listStudentNotices: createListStudentNotices({ notices }),
    persons,
    normalizeEmail,
    findDemoWebProfile: (email: string) =>
      input.adminState ? undefined : findDemoWebProfile(email),
    findWebProfile: (profile: Parameters<typeof findWebProfile>[0]) =>
      findWebProfile({
        ...profile,
        allowDemo: !input.adminState && profile.allowDemo !== false,
      }),
    getNewAccountWebProfile,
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

function createPersistentDirectory(
  input: CreateSdkInput & {
    operationalSessions: OperationalSessionRepository
  },
  store: AdminDirectoryStore,
) {
  const now = input.invitationClock ?? Date.now
  async function open(state: AdminDirectoryState | null) {
    const persons = new InMemoryPersonRepository(
      state?.people,
      state?.organizations,
    )
    const courses = new InMemoryCourseRepository()
    for (const course of state?.courses ?? []) await courses.save(course)
    for (const { personId, courseId } of state?.enrollments ?? [])
      await courses.enroll(personId, courseId)
    const planning = new InMemoryPlanningRepository(
      state?.planningCourses,
      state?.sessions,
      state?.planningCourseReceipts,
    )

    return {
      directory: {
        ...createDirectory({
          ...input,
          persons,
          courses,
          planning,
          projectInvitationDelivery: createPersonInvitationDeliveryProjection({
            invitations: persons,
            now,
          }),
        }),
        ...createPersonInvitations({
          organizations: createOrganizationRepository(persons),
          persons,
          invitations: persons,
          now,
          generateToken:
            input.invitationTokenGenerator ??
            (() => randomBytes(32).toString('base64url')),
          generateAttemptId: randomUUID,
        }),
      },
      snapshot: (): AdminDirectoryState => ({
        version: 2,
        ...persons.snapshot(),
        ...courses.snapshot(),
        ...planning.snapshot(),
      }),
    }
  }

  const { read, mutate } = createAdminDirectoryRunner({ store, open })
  return {
    afterAuth: read((directory) => directory.afterAuth),
    hasDirectoryPerson: read((directory) => directory.hasDirectoryPerson),
    createOrganization: mutate((directory) => directory.createOrganization),
    getOrganization: read((directory) => directory.getOrganization),
    getOrganizationDashboard: read(
      (directory) => directory.getOrganizationDashboard,
    ),
    patchOrganization: mutate((directory) => directory.patchOrganization),
    invitePerson: unavailableLegacyInvitation,
    issuePersonInvitation: mutate(
      (directory) => directory.issuePersonInvitation,
    ),
    reissuePersonInvitation: mutate(
      (directory) => directory.reissuePersonInvitation,
    ),
    completePersonInvitationDelivery: mutate(
      (directory) => directory.completePersonInvitationDelivery,
    ),
    redeemPersonInvitation: mutate(
      (directory) => directory.redeemPersonInvitation,
    ),
    listPeople: read((directory) => directory.listPeople),
    getPerson: read((directory) => directory.getPerson),
    patchPerson: mutate((directory) => directory.patchPerson),
    deletePerson: mutate((directory) => directory.deletePerson),
    createCourse: mutate((directory) => directory.createCourse),
    listCourses: read((directory) => directory.listCourses),
    getCourse: read((directory) => directory.getCourse),
    modifyCourse: mutate((directory) => directory.modifyCourse),
    removeCourse: mutate((directory) => directory.removeCourse),
    enrollPersonInCourse: mutate((directory) => directory.enrollPersonInCourse),
    unenrollPersonFromCourse: mutate(
      (directory) => directory.unenrollPersonFromCourse,
    ),
    listCoursePeople: read((directory) => directory.listCoursePeople),
    listCourseStudents: read((directory) => directory.listCourseStudents),
    listRosterStudents: read((directory) => directory.listRosterStudents),
    listStudentCourses: read((directory) => directory.listStudentCourses),
    listStudentPlannedSessions: read(
      (directory) => directory.listStudentPlannedSessions,
    ),
    getTeacherAttendanceContexts: read(
      (directory) => directory.getTeacherAttendanceContexts,
    ),
    getTeacherCourseContext: read(
      (directory) => directory.getTeacherCourseContext,
    ),
    getNextScheduledSession: read(
      (directory) => directory.getNextScheduledSession,
    ),
    listPlanningCourses: read((directory) => directory.listPlanningCourses),
    getPlanningCourse: read((directory) => directory.getPlanningCourse),
    createPlanningCourse: mutate((directory) => directory.createPlanningCourse),
    modifyPlanningCourse: mutate((directory) => directory.modifyPlanningCourse),
    removePlanningCourse: mutate((directory) => directory.removePlanningCourse),
    listScheduledSessions: read((directory) => directory.listScheduledSessions),
    createScheduledSession: mutate(
      (directory) => directory.createScheduledSession,
    ),
    modifyScheduledSession: mutate(
      (directory) => directory.modifyScheduledSession,
    ),
    removeScheduledSession: mutate(
      (directory) => directory.removeScheduledSession,
    ),
    createScheduledSessionBatch: mutate(
      (directory) => directory.createScheduledSessionBatch,
    ),
  }
}
