import type { Course } from './course'
import type { Organization } from './organization'
import type { OrganizationPerson } from './person'
import type { PersonInvitation } from './person-invitation'
import type {
  PlanningCourse,
  PlanningCourseReceipt,
  ScheduledSessionRecord,
} from './planning'
import type { Uuid } from './scalars'
import type { Result } from '../shared/result'

export type AdminDirectoryState = {
  version: 1 | 2
  organizations: Organization[]
  people: AdminDirectoryPerson[]
  courses: Course[]
  enrollments: AdminDirectoryEnrollment[]
  planningCourses: PlanningCourse[]
  sessions: ScheduledSessionRecord[]
  planningCourseReceipts?: PlanningCourseReceipt[]
}

export type AdminDirectoryPerson = OrganizationPerson & {
  readonly invitation?: PersonInvitation
}

export type AdminDirectoryEnrollment = { personId: Uuid; courseId: Uuid }

export type AdminDirectoryChanges = {
  upserts?: Partial<Omit<AdminDirectoryState, 'version'>>
  deletes?: {
    organizations?: Uuid[]
    people?: Uuid[]
    courses?: Uuid[]
    enrollments?: AdminDirectoryEnrollment[]
    planningCourses?: Uuid[]
    sessions?: Uuid[]
  }
  deleteByParent?: {
    enrollmentsByCourse?: Uuid[]
    enrollmentsByPerson?: Uuid[]
    sessionsByCourse?: Uuid[]
    planningStudents?: { organizationId: Uuid; personId: Uuid }[]
  }
  sessionBatch?: Omit<ScheduledSessionRecord, 'date' | 'id'> & {
    sessions: Pick<ScheduledSessionRecord, 'date' | 'id'>[]
  }
}

export type AdminDirectoryPatch = {
  revision: number
  changes: AdminDirectoryChanges
}

export type AdminDirectoryRevision = {
  revision: number
  state: AdminDirectoryState | null
}

export type AdminDirectoryStore = {
  read(): Promise<Result<AdminDirectoryRevision>>
  save(input: AdminDirectoryPatch): Promise<Result<boolean>>
}
