import { createHash, randomUUID } from 'node:crypto'
import type { Person } from '../domain/person'
import type { PersonRepository } from '../domain/person-repository'
import type { PlanningCourse, PlanningCourseReceipt } from '../domain/planning'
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

type CourseDetails = Pick<PlanningCourse, 'name' | 'teacherId' | 'studentIds'>
type NewCourseReceipt = Omit<PlanningCourseReceipt, 'courseId'>
type PlanningCourseDeps = {
  persons: PersonRepository
  planning: PlanningRepository
}

function parseFields(input: PlanningCourseFields): Result<CourseDetails> {
  const name = parseNonEmptyText(input.name, 'El nombre')
  if (!name.ok) return name
  const teacherId = parseUuid(input.teacherId)
  if (!teacherId.ok) return teacherId
  const studentIds = new Set<Uuid>()
  for (const id of input.studentIds) {
    const studentId = parseUuid(id)
    if (!studentId.ok) return studentId
    const normalized = asUuid(studentId.value.toLowerCase())
    if (studentIds.has(normalized)) {
      return err(new AppError('VALIDATION', 'El alumnado no puede repetirse.'))
    }
    studentIds.add(normalized)
  }
  return ok({
    name: name.value,
    teacherId: asUuid(teacherId.value.toLowerCase()),
    studentIds: [...studentIds],
  })
}

function validateAssignments(
  people: Person[],
  fields: CourseDetails,
): Result<CourseDetails> {
  const byId = new Map(
    people.map((person) => [person.id.toLowerCase(), person]),
  )
  const teacher = byId.get(fields.teacherId)
  if (!teacher || !isTeacher(teacher.roles) || isStudent(teacher.roles)) {
    return err(
      new AppError(
        'VALIDATION',
        'El profesor debe pertenecer a la organización.',
      ),
    )
  }
  const studentIds: Uuid[] = []
  for (const id of fields.studentIds) {
    const student = byId.get(id)
    if (!student || !isStudent(student.roles) || student.roles.length !== 1) {
      return err(
        new AppError(
          'VALIDATION',
          'El alumnado debe pertenecer a la organización.',
        ),
      )
    }
    studentIds.push(student.id)
  }
  return ok({ ...fields, teacherId: teacher.id, studentIds })
}

function createReceipt(
  admin: Person,
  key: Uuid,
  fields: CourseDetails,
): NewCourseReceipt {
  const canonicalFields = [
    fields.name,
    fields.teacherId,
    [...fields.studentIds].sort(),
  ]
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(canonicalFields))
    .digest('hex')
  return {
    organizationId: admin.organizationId,
    actorId: admin.id,
    key: asUuid(key.toLowerCase()),
    fingerprint,
  }
}

export function createPlanningCourses({
  persons,
  planning,
}: PlanningCourseDeps) {
  const { requirePlanningAdmin, requireCourse } = createPlanningAccess(
    persons,
    planning,
  )

  function replayCourse(
    receipt: NewCourseReceipt,
  ): Result<PlanningCourse> | undefined {
    const saved = planning.findCourseReceipt(receipt)
    if (!saved) return undefined
    if (saved.fingerprint !== receipt.fingerprint) {
      return err(
        new AppError(
          'CONFLICT',
          'La clave del alta ya se usó con otros datos.',
        ),
      )
    }
    const course = planning.findCourse(saved.courseId)
    if (!course || course.organizationId !== receipt.organizationId) {
      return err(
        new AppError('CONFLICT', 'El curso de esta alta ya se retiró.'),
      )
    }
    return ok(course)
  }

  return {
    async listPlanningCourses(
      input: PlanningAccess,
    ): Promise<Result<PlanningCourse[]>> {
      const admin = await requirePlanningAdmin(input)
      return admin.ok
        ? ok(planning.listCourses(admin.value.organizationId))
        : admin
    },
    getPlanningCourse: requireCourse,
    async createPlanningCourse(
      input: PlanningAccess &
        PlanningCourseFields & { idempotencyKey?: string },
    ): Promise<Result<PlanningCourse>> {
      const admin = await requirePlanningAdmin(input)
      if (!admin.ok) return admin
      const key =
        input.idempotencyKey === undefined
          ? ok(null)
          : parseUuid(input.idempotencyKey)
      if (!key.ok) return key
      const fields = parseFields(input)
      if (!fields.ok) return fields
      const receipt =
        key.value && createReceipt(admin.value, key.value, fields.value)
      const replay = receipt && replayCourse(receipt)
      if (replay) return replay

      const organizationId = admin.value.organizationId
      const people = await persons.listByOrganization(organizationId)
      const confirmed = receipt && replayCourse(receipt)
      if (confirmed) return confirmed
      const assignments = validateAssignments(people, fields.value)
      if (!assignments.ok) return assignments
      const course = {
        id: asUuid(randomUUID()),
        organizationId,
        ...assignments.value,
        version: 1,
      }
      planning.saveCourse(course)
      if (receipt)
        planning.saveCourseReceipt({ ...receipt, courseId: course.id })
      return ok(course)
    },
    async modifyPlanningCourse(
      input: PlanningCourseAccess & PlanningCourseFields & { version: number },
    ): Promise<Result<PlanningCourse>> {
      if (!Number.isSafeInteger(input.version) || input.version < 1) {
        return err(
          new AppError(
            'VALIDATION',
            'La versión del curso debe ser un entero positivo.',
          ),
        )
      }
      const course = await requireCourse(input)
      if (!course.ok) return course
      const people = await persons.listByOrganization(
        course.value.organizationId,
      )
      const current = planning.findCourse(course.value.id)
      if (!current) return err(new AppError('NOT_FOUND', 'El curso no existe.'))
      if (current.version !== input.version) {
        return err(
          new AppError(
            'CONFLICT',
            'El curso cambió. Consulta la ficha actualizada.',
          ),
        )
      }
      const fields = parseFields(input)
      if (!fields.ok) return fields
      const assignments = validateAssignments(people, fields.value)
      if (!assignments.ok) return assignments
      const next = {
        ...current,
        ...assignments.value,
        version: current.version + 1,
      }
      planning.saveCourse(next)
      return ok(next)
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
