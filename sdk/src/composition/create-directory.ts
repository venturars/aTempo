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
import type { PersonInvitationDeliveryProjection } from '../application/person-invitations'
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
import type { OrganizationRepository } from '../domain/organization-repository'
import type { InMemoryPersonRepository } from '../infrastructure/in-memory-person-repository'
import type { InMemoryPlanningRepository } from '../infrastructure/in-memory-planning-repository'
import type { Person } from '../domain/person'
import { isStudent } from '../domain/roles'
import { ok, type Result } from '../shared/result'
import {
  createPostgresHealthClient,
  type FetchLike,
} from '../infrastructure/postgres-health-client'

type DirectoryInput = {
  persons: InMemoryPersonRepository
  courses: CourseRepository & EnrollmentRepository
  planning: InMemoryPlanningRepository
  operationalSessions: OperationalSessionRepository
  projectInvitationDelivery?: PersonInvitationDeliveryProjection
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
  const directory = { organizations, persons, courses }

  return {
    afterAuth,
    hasDirectoryPerson: async ({ email }: { email: string }) =>
      ok((await persons.findByEmail(normalizeEmail(email))) !== null),
    createOrganization: createCreateOrganization(directory),
    getOrganization: createGetOrganization({ organizations }),
    patchOrganization: createPatchOrganization({ organizations }),
    invitePerson: createInvitePerson(directory),
    listPeople: createListPeople({
      ...directory,
      projectInvitationDelivery: input.projectInvitationDelivery,
    }),
    getPerson: createGetPerson({ persons }),
    patchPerson: createPatchPerson({
      persons,
      assignedCourseCount,
      planning,
      projectInvitationDelivery: input.projectInvitationDelivery,
    }),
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
    ...createPlanningCourses({ persons, planning }),
    ...createScheduledSessions({ persons, planning }),
    // Alumnado del directorio: el roster de la pestaña Hoy y del historial sale de aquí.
    listRosterStudents: async (): Promise<Result<Person[]>> =>
      ok(persons.listAllPeople().filter((person) => isStudent(person.roles))),
  }
}
