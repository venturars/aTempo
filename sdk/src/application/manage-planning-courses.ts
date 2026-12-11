import { randomUUID } from 'node:crypto'
import type { PersonRepository } from '../domain/person-repository'
import type { PlanningCourse } from '../domain/planning'
import type { PlanningRepository } from '../domain/planning-repository'
import { isStudent, isTeacher } from '../domain/roles'
import { asUuid, parseUuid, type Uuid } from '../domain/scalars'
import { parseNonEmptyText } from '../domain/text'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import {
  createPlanningAccess,
  type PlanningAccess,
  type PlanningCourseAccess,
} from './planning-access'

export type PlanningCourseFields = {
  name: string
  teacherId: string
  studentIds: string[]
}

type PlanningCourseDeps = {
  persons: PersonRepository
  planning: PlanningRepository
}

export function createPlanningCourses({
  persons,
  planning,
}: PlanningCourseDeps) {
  const { requireOrganization, requireCourse } = createPlanningAccess(
    persons,
    planning,
  )

  async function saveCourse(
    organizationId: Uuid,
    courseId: Uuid,
    input: PlanningCourseFields,
  ): Promise<Result<PlanningCourse>> {
    const name = parseNonEmptyText(input.name, 'El nombre')
    if (!name.ok) return name
    const teacherId = parseUuid(input.teacherId)
    if (!teacherId.ok) return teacherId
    const people = await persons.listByOrganization(organizationId)
    const byId = new Map(people.map((person) => [person.id, person]))
    const teacher = byId.get(teacherId.value)
    if (!teacher || !isTeacher(teacher.roles) || isStudent(teacher.roles)) {
      return err(
        new AppError(
          'VALIDATION',
          'El profesor debe pertenecer a la organización.',
        ),
      )
    }

    const studentIds = new Set<Uuid>()
    for (const id of input.studentIds) {
      const studentId = parseUuid(id)
      if (!studentId.ok) return studentId
      if (studentIds.has(studentId.value)) {
        return err(
          new AppError('VALIDATION', 'El alumnado no puede repetirse.'),
        )
      }
      const student = byId.get(studentId.value)
      if (!student || !isStudent(student.roles) || student.roles.length !== 1) {
        return err(
          new AppError(
            'VALIDATION',
            'El alumnado debe pertenecer a la organización.',
          ),
        )
      }
      studentIds.add(studentId.value)
    }

    const course = {
      id: courseId,
      organizationId,
      name: name.value,
      teacherId: teacherId.value,
      studentIds: [...studentIds],
    }
    planning.saveCourse(course)
    return ok(course)
  }

  return {
    async listPlanningCourses(
      input: PlanningAccess,
    ): Promise<Result<PlanningCourse[]>> {
      const organization = await requireOrganization(input)
      return organization.ok
        ? ok(planning.listCourses(organization.value))
        : organization
    },
    getPlanningCourse: requireCourse,
    async createPlanningCourse(
      input: PlanningAccess & PlanningCourseFields,
    ): Promise<Result<PlanningCourse>> {
      const organization = await requireOrganization(input)
      return organization.ok
        ? saveCourse(organization.value, asUuid(randomUUID()), input)
        : organization
    },
    async modifyPlanningCourse(
      input: PlanningCourseAccess & PlanningCourseFields,
    ): Promise<Result<PlanningCourse>> {
      const course = await requireCourse(input)
      return course.ok
        ? saveCourse(course.value.organizationId, course.value.id, input)
        : course
    },
    async removePlanningCourse(
      input: PlanningCourseAccess,
    ): Promise<Result<void>> {
      const course = await requireCourse(input)
      if (!course.ok) return course
      planning.removeCourse(course.value.id)
      return ok(undefined)
    },
  }
}
