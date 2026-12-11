import type { PersonRepository } from '../domain/person-repository'
import { isStudent, isTeacher } from '../domain/roles'
import { parseUuid, type Uuid } from '../domain/scalars'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

export async function validateCourseEnrollment(
  persons: PersonRepository,
  organizationId: Uuid,
  input?: string[],
): Promise<Result<Uuid[] | undefined>> {
  if (input === undefined) return ok(undefined)

  const personIds = new Set<Uuid>()
  for (const id of input) {
    const parsedId = parseUuid(id)
    if (!parsedId.ok) return parsedId
    if (personIds.has(parsedId.value)) {
      return err(
        new AppError('VALIDATION', 'La matrícula contiene personas repetidas.'),
      )
    }
    personIds.add(parsedId.value)
  }
  if (personIds.size === 0) return ok([])

  const people = await persons.listByOrganization(organizationId)
  const byId = new Map(people.map((person) => [person.id, person]))
  let teacherCount = 0
  for (const id of personIds) {
    const person = byId.get(id)
    if (!person) return err(new AppError('NOT_FOUND', 'La persona no existe.'))
    if (isTeacher(person.roles)) teacherCount += 1
    else if (!isStudent(person.roles)) {
      return err(
        new AppError(
          'VALIDATION',
          'Solo se puede matricular a un alumno o a un profesor.',
        ),
      )
    }
  }

  if (teacherCount > 1) {
    return err(
      new AppError('VALIDATION', 'Solo se puede asignar un profesor al curso.'),
    )
  }
  return ok([...personIds])
}
