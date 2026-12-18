import type { ClassStudent } from '../domain/attendance-record'
import type { NoticeClass } from '../domain/class-notice'
import { parseEmail } from '../domain/email'
import type { PersonRepository } from '../domain/person-repository'
import type { PlanningRepository } from '../domain/planning-repository'
import { isStudent } from '../domain/roles'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

type StudentCourses = {
  courses: Pick<NoticeClass, 'id' | 'courseName'>[]
  student: ClassStudent
}

export function createListStudentCourses({
  persons,
  planning,
}: {
  persons: Pick<PersonRepository, 'findByEmail'>
  planning: Pick<PlanningRepository, 'listCourses'>
}) {
  return async ({
    actorEmail,
  }: {
    actorEmail: string
  }): Promise<Result<StudentCourses>> => {
    const email = parseEmail(actorEmail)
    const person = email.ok ? await persons.findByEmail(email.value) : null
    if (
      !person ||
      person.invitationStatus !== 'active' ||
      !isStudent(person.roles)
    ) {
      return err(new AppError('FORBIDDEN', 'Se requiere un perfil de alumno.'))
    }
    const courses = planning
      .listCourses(person.organizationId)
      .filter(
        (course) =>
          course.organizationId === person.organizationId &&
          course.studentIds.includes(person.id),
      )
      .map((course) => ({ id: course.id, courseName: course.name }))
    return ok({
      courses,
      student: {
        studentId: person.id,
        email: person.email,
        name: `${person.firstName} ${person.lastName}`,
      },
    })
  }
}
