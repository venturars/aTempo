import type { Course } from './course'
import type { ContractAddress } from './contract-address'
import type { Uuid } from './scalars'
import type { NonEmptyText } from './text'
import type { Result } from '../shared/result'

export type CourseRepository = {
  findById(courseId: Uuid): Promise<Course | null>
  findByOrganizationAndAcronym(
    organizationId: Uuid,
    acronym: NonEmptyText,
  ): Promise<Course | null>
  findByContractAddress(
    contractAddress: ContractAddress,
  ): Promise<Course | null>
  listByOrganization(organizationId: Uuid): Promise<Course[]>
  create(course: Course, personIds?: readonly Uuid[]): Promise<Result<Course>>
  modify(
    previous: Course,
    course: Course,
    personIds?: readonly Uuid[],
  ): Promise<Result<Course>>
  remove(courseId: Uuid): Promise<void>
}
