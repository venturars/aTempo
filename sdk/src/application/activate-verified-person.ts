import { activatePendingPerson } from '../domain/pending-person-activation'
import { ok, type Result } from '../shared/result'
import {
  createCheckAuthenticatedEmail,
  type AfterAuthDeps,
  type AfterAuthInput,
  type AfterAuthValue,
} from './after-auth'

export type ActivateVerifiedPersonInput = AfterAuthInput
export type ActivateVerifiedPersonValue = AfterAuthValue
export type ActivateVerifiedPersonDeps = AfterAuthDeps

/**
 * Activa la ficha pendiente cuyo correo coincide con el de una identidad cuyo
 * correo el servidor ya ha verificado. Sin ficha, o con una ficha que no se
 * puede activar, no escribe nada y devuelve `person: null`.
 */
export function createActivateVerifiedPerson(deps: ActivateVerifiedPersonDeps) {
  const checkAuthenticatedEmail = createCheckAuthenticatedEmail(deps)
  return async function activateVerifiedPerson(
    input: ActivateVerifiedPersonInput,
  ): Promise<Result<ActivateVerifiedPersonValue>> {
    const normalized = await checkAuthenticatedEmail(input)
    if (!normalized.ok) return normalized
    const email = normalized.value

    const found = await deps.persons.findByEmail(email)
    if (!found) return ok({ email, person: null })
    if (found.invitationStatus === 'active') {
      return ok({ email, person: found })
    }

    const activated = activatePendingPerson(found)
    if (!activated.ok) return ok({ email, person: null })
    await deps.persons.save(activated.value)
    return ok({ email, person: activated.value })
  }
}
