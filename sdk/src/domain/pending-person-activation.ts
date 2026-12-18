import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import type { Person } from './person'
import { isInvitedRole } from './person-invitation'

/**
 * Activa la ficha pendiente de un profesor o un alumno. Una ficha ya activa
 * se devuelve igual; cualquier otra ficha no se puede activar por este camino.
 */
export function activatePendingPerson(person: Person): Result<Person> {
  if (person.invitationStatus === 'active') return ok(person)
  const hasSingleInvitedRole =
    person.roles.length === 1 && isInvitedRole(person.roles[0])
  if (person.invitationStatus !== 'pending' || !hasSingleInvitedRole) {
    return err(
      new AppError(
        'VALIDATION',
        'La ficha no se puede activar con el correo verificado.',
      ),
    )
  }
  return ok({ ...person, invitationStatus: 'active' })
}
