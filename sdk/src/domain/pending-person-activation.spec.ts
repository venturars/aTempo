import { asEmail } from './email'
import { asIdentificationDocument } from './identifier'
import { activatePendingPerson } from './pending-person-activation'
import type { Person } from './person'
import type { PersonRole } from './person-role'
import { asUuid } from './scalars'
import { asNonEmptyText } from './text'

function personWith(
  roles: PersonRole[],
  invitationStatus: Person['invitationStatus'],
): Person {
  return {
    id: asUuid('11111111-1111-1111-1111-111111111111'),
    organizationId: asUuid('22222222-2222-2222-2222-222222222222'),
    email: asEmail('ada@atempo.test'),
    firstName: asNonEmptyText('Ada'),
    lastName: asNonEmptyText('López'),
    identificationDocument: asIdentificationDocument('12345678A'),
    birthDate: null,
    phone: null,
    roles,
    invitationStatus,
  }
}

describe('activatePendingPerson', () => {
  it.each<PersonRole>(['teacher', 'student'])(
    'activa una ficha pendiente de %s y conserva el resto',
    (role) => {
      const pending = personWith([role], 'pending')
      const result = activatePendingPerson(pending)
      expect(result).toEqual({
        ok: true,
        value: { ...pending, invitationStatus: 'active' },
      })
    },
  )

  it('devuelve igual una ficha ya activa', () => {
    const active = personWith(['student'], 'active')
    expect(activatePendingPerson(active)).toEqual({ ok: true, value: active })
  })

  it.each([
    [['organization_admin']],
    [['teacher', 'organization_admin']],
    [[]],
  ])('rechaza una ficha pendiente con los roles %j', (roles) => {
    const result = activatePendingPerson(
      personWith(roles as PersonRole[], 'pending'),
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION' } })
  })
})
