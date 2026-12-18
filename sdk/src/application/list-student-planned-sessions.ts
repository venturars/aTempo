import { parseEmail } from '../domain/email'
import type { PersonRepository } from '../domain/person-repository'
import type { PlanningRepository } from '../domain/planning-repository'
import type { ScheduledSessionRecord } from '../domain/planning'
import type { ClassStudent } from '../domain/attendance-record'
import type { NoticeClass } from '../domain/class-notice'
import { isStudent } from '../domain/roles'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

type StudentPlannedSession = {
  session: ScheduledSessionRecord
  course: NoticeClass
  student: ClassStudent
}

export function createListStudentPlannedSessions({
  persons,
  planning,
}: {
  persons: Pick<PersonRepository, 'findByEmail' | 'findById'>
  planning: Pick<PlanningRepository, 'listCourses' | 'listSessions'>
}) {
  return async ({
    actorEmail,
    date,
  }: {
    actorEmail: string
    date?: string
  }): Promise<Result<StudentPlannedSession[]>> => {
    const email = parseEmail(actorEmail)
    const person = email.ok ? await persons.findByEmail(email.value) : null
    if (
      !person ||
      person.invitationStatus !== 'active' ||
      !isStudent(person.roles)
    ) {
      return err(new AppError('FORBIDDEN', 'Se requiere un perfil de alumno.'))
    }
    const sessions: StudentPlannedSession[] = []
    for (const course of planning.listCourses(person.organizationId)) {
      if (
        course.organizationId !== person.organizationId ||
        !course.studentIds.includes(person.id)
      )
        continue
      const teacher = await persons.findById(course.teacherId)
      if (!teacher || teacher.organizationId !== person.organizationId) continue
      for (const session of planning.listSessions(course.id)) {
        if (
          (date !== undefined && session.date !== date) ||
          session.courseId !== course.id ||
          session.organizationId !== person.organizationId
        )
          continue
        sessions.push({
          session,
          course: {
            id: course.id,
            courseName: course.name,
            startsAt: session.startsAt,
            endsAt: session.endsAt,
            teacherEmail: teacher.email,
          },
          student: {
            studentId: person.id,
            email: person.email,
            name: `${person.firstName} ${person.lastName}`,
          },
        })
      }
    }
    return ok(sessions)
  }
}
