import type { AdminApi, ApiPerson, ApiResult } from '@web/admin/adminApi'

// La administración de Electron todavía no habla con api-router (#265): la cuenta de demo
// usa esta API en memoria con la organización de ejemplo. Los datos duran lo que la app.

const organization = { id: 'org-neoland', name: 'Neoland', tax_id: 'B87654321' }

function demoPerson(
  id: string,
  firstName: string,
  lastName: string,
  document: string,
  email: string,
  birthDate: string,
  phone: string | null,
  roles: ApiPerson['roles']
): ApiPerson {
  return {
    id,
    organization_id: organization.id,
    first_name: firstName,
    last_name: lastName,
    identification_document: document,
    email,
    birth_date: birthDate,
    phone,
    roles,
    invitation_status: 'active'
  }
}

const people: ApiPerson[] = [
  demoPerson(
    'person-admin',
    'Ventura',
    'Rodríguez',
    '50123456K',
    'profesor@atempo.test',
    '1990-04-12',
    '+34 600 111 222',
    ['organization_admin', 'teacher']
  ),
  demoPerson(
    'person-teacher',
    'Lucía',
    'García',
    '23456789D',
    'lucia@neoland.example',
    '1988-09-30',
    '+34 600 333 444',
    ['teacher']
  ),
  demoPerson(
    'person-student-ana',
    'Ana',
    'López',
    '34567890V',
    'ana@neoland.example',
    '2001-02-15',
    null,
    ['student']
  ),
  demoPerson(
    'person-student-luis',
    'Luis',
    'Martín',
    '45678901G',
    'luis@neoland.example',
    '1999-11-03',
    null,
    ['student']
  )
]
let lastId = people.length

function ok<T>(value: T): Promise<ApiResult<T>> {
  return Promise.resolve({ ok: true, value })
}

function notFound<T>(): Promise<ApiResult<T>> {
  return Promise.resolve({
    ok: false,
    error: 'No se encuentra la persona en la organización.',
    unauthenticated: false
  })
}

export const demoAdminApi: AdminApi = {
  // La cuenta de demo entra como el admin de Neoland.
  readSessionPerson: () => ok(people[0]),
  getOrganization: () => ok(organization),
  listPeople: () => ok([...people]),
  invitePerson: (_organizationId, fields) => {
    lastId += 1
    const { role, ...personFields } = fields
    const person: ApiPerson = {
      id: `person-${lastId}`,
      organization_id: organization.id,
      ...personFields,
      roles: [role],
      invitation_status: 'pending'
    }
    people.push(person)
    return ok(person)
  },
  patchPerson: (personId, fields) => {
    const index = people.findIndex((person) => person.id === personId)
    if (index === -1) return notFound()
    people[index] = { ...people[index], ...fields }
    return ok(people[index])
  },
  deletePerson: (personId) => {
    const index = people.findIndex((person) => person.id === personId)
    if (index === -1) return notFound()
    people.splice(index, 1)
    return ok(null)
  }
}
