import { createHash, randomUUID } from 'node:crypto'
import type { Person } from '../domain/person'
import type { PersonRepository } from '../domain/person-repository'
import {
  planningTeacherIds,
  type PlanningCourse,
  type PlanningCourseReceipt,
} from '../domain/planning'
import type { PlanningRepository } from '../domain/planning-repository'
import type { TeacherSessionRepository } from '../domain/teacher-session-repository'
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
  teacherId?: string
  teacherIds?: string[]
  studentIds: string[]
}

type CourseTeachers = Pick<PlanningCourse, 'teacherId' | 'teacherIds'>
type CourseDetails = CourseTeachers &
  Pick<PlanningCourse, 'name' | 'studentIds'>
type NewCourseReceipt = Omit<PlanningCourseReceipt, 'courseId'>
type PlanningCourseDeps = {
  persons: PersonRepository
  planning: PlanningRepository
  attendance: TeacherSessionRepository
}

function parseAssignmentIds(
  ids: readonly string[],
  label: string,
): Result<Uuid[]> {
  const parsedIds = new Set<Uuid>()
  for (const id of ids) {
    const parsed = parseUuid(id)
    if (!parsed.ok) return parsed
    const normalized = asUuid(parsed.value.toLowerCase())
    if (parsedIds.has(normalized)) {
      return err(new AppError('VALIDATION', label))
    }
    parsedIds.add(normalized)
  }
  return ok([...parsedIds])
}

function parseTeachers(
  input: Partial<PlanningCourseFields>,
): Result<CourseTeachers> {
  const ids =
    input.teacherIds ?? (input.teacherId === undefined ? [] : [input.teacherId])
  const teachers = parseAssignmentIds(ids, 'El profesorado no puede repetirse.')
  if (!teachers.ok) return teachers
  const [teacherId] = teachers.value
  if (
    teacherId === undefined ||
    (input.teacherId !== undefined &&
      teacherId !== input.teacherId.toLowerCase())
  ) {
    return err(
      new AppError(
        'VALIDATION',
        'Selecciona el profesorado y su primer profesor.',
      ),
    )
  }
  return ok({
    teacherId,
    teacherIds: teachers.value.length > 1 ? teachers.value : undefined,
  })
}

function parseFields(input: PlanningCourseFields): Result<CourseDetails> {
  const name = parseNonEmptyText(input.name, 'El nombre')
  if (!name.ok) return name
  const teachers = parseTeachers(input)
  if (!teachers.ok) return teachers
  const studentIds = parseAssignmentIds(
    input.studentIds,
    'El alumnado no puede repetirse.',
  )
  if (!studentIds.ok) return studentIds
  return ok({
    name: name.value,
    ...teachers.value,
    studentIds: studentIds.value,
  })
}

function validateTeachers(
  byId: ReadonlyMap<string, Person>,
  fields: CourseTeachers,
): Result<CourseTeachers> {
  const teacherIds: Uuid[] = []
  for (const id of planningTeacherIds(fields)) {
    const teacher = byId.get(id)
    if (!teacher || !isTeacher(teacher.roles) || isStudent(teacher.roles)) {
      return err(
        new AppError(
          'VALIDATION',
          'El profesorado debe pertenecer a la organización.',
        ),
      )
    }
    teacherIds.push(teacher.id)
  }
  return ok({
    teacherId: teacherIds[0]!,
    teacherIds: teacherIds.length > 1 ? teacherIds : undefined,
  })
}

function validateStudents(
  byId: ReadonlyMap<string, Person>,
  ids: readonly Uuid[],
): Result<Uuid[]> {
  const studentIds: Uuid[] = []
  for (const id of ids) {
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
  return ok(studentIds)
}

function peopleById(people: Person[]): Map<string, Person> {
  return new Map(people.map((person) => [person.id.toLowerCase(), person]))
}

function createReceipt(
  admin: Person,
  key: Uuid,
  fields: CourseDetails,
): NewCourseReceipt {
  const canonicalFields = [
    fields.name,
    fields.teacherIds
      ? [fields.teacherId, ...fields.teacherIds.slice(1).sort()]
      : fields.teacherId,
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
  attendance,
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
      const byId = peopleById(people)
      const teachers = validateTeachers(byId, fields.value)
      if (!teachers.ok) return teachers
      const students = validateStudents(byId, fields.value.studentIds)
      if (!students.ok) return students
      const course = {
        id: asUuid(randomUUID()),
        organizationId,
        name: fields.value.name,
        ...teachers.value,
        studentIds: students.value,
        version: 1,
      }
      planning.saveCourse(course)
      if (receipt)
        planning.saveCourseReceipt({ ...receipt, courseId: course.id })
      return ok(course)
    },
    async modifyPlanningCourse(
      input: PlanningCourseAccess &
        Partial<PlanningCourseFields> & { version: number },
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
      const changesTeachers =
        input.teacherId !== undefined || input.teacherIds !== undefined
      const changesStudents = input.studentIds !== undefined
      const byId =
        changesTeachers || changesStudents
          ? peopleById(
              await persons.listByOrganization(course.value.organizationId),
            )
          : new Map<string, Person>()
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
      const name =
        input.name === undefined
          ? ok(current.name)
          : parseNonEmptyText(input.name, 'El nombre')
      if (!name.ok) return name
      const teachers = changesTeachers ? parseTeachers(input) : ok(current)
      if (!teachers.ok) return teachers
      const confirmedTeachers = changesTeachers
        ? validateTeachers(byId, teachers.value)
        : ok(current)
      if (!confirmedTeachers.ok) return confirmedTeachers
      const students =
        input.studentIds === undefined
          ? ok(current.studentIds)
          : parseAssignmentIds(
              input.studentIds,
              'El alumnado no puede repetirse.',
            )
      if (!students.ok) return students
      const confirmedStudents = changesStudents
        ? validateStudents(byId, students.value)
        : students
      if (!confirmedStudents.ok) return confirmedStudents
      if (input.name === undefined && !changesTeachers && !changesStudents)
        return ok(current)
      const next = {
        ...current,
        name: name.value,
        teacherId: confirmedTeachers.value.teacherId,
        teacherIds: confirmedTeachers.value.teacherIds,
        studentIds: confirmedStudents.value,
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
      for (const session of planning.listSessions(course.value.id)) {
        if (session.attendanceFrozen) {
          if (!attendance.cancelOpening)
            return err(
              new AppError(
                'CONFLICT',
                'El curso contiene una sesión con lista de asistencia.',
              ),
            )
          const cancelled = await attendance.cancelOpening(
            session.id,
            session.version ?? 1,
          )
          if (!cancelled.ok) return cancelled
          if (!cancelled.value)
            return err(
              new AppError(
                'CONFLICT',
                'El curso contiene una sesión con lista de asistencia.',
              ),
            )
          continue
        }
        const stored = await attendance.findById(session.id)
        if (!stored.ok) return stored
        if (stored.value !== null)
          return err(
            new AppError(
              'CONFLICT',
              'El curso contiene una sesión con lista de asistencia.',
            ),
          )
      }
      planning.removeCourse(course.value.id)
      return ok(undefined)
    },
  }
}
