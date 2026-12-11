import type { Course } from './course'
import type { Organization } from './organization'
import type { OrganizationPerson } from './person'
import type { PlanningCourse, ScheduledSession } from './planning'
import type { Uuid } from './scalars'
import type { Result } from '../shared/result'

export type AdminDirectoryState = {
  version: 1
  organizations: Organization[]
  people: OrganizationPerson[]
  courses: Course[]
  enrollments: { personId: Uuid; courseId: Uuid }[]
  planningCourses: PlanningCourse[]
  sessions: ScheduledSession[]
}

export type AdminDirectoryRevision = {
  revision: number
  state: AdminDirectoryState | null
}

export type AdminDirectoryStore = {
  read(): Promise<Result<AdminDirectoryRevision>>
  save(input: {
    revision: number
    state: AdminDirectoryState
  }): Promise<Result<boolean>>
}
