import { createSdk } from '../composition/create-sdk'
import type {
  AdminDirectoryPatch,
  AdminDirectoryState,
  AdminDirectoryStore,
} from '../domain/admin-directory-state'
import type { PersonRole } from '../domain/person-role'
import { err, ok } from '../shared/result'
import { AppError } from '../shared/app-error'

const organizationId = '497f515e-7359-423a-bacb-d06037b8c2bd'
const otherOrganizationId = '497f515e-7359-423a-bacb-d06037b8c2be'

function pendingPerson(
  id: string,
  email: string,
  roles: PersonRole[],
  document: string,
  orgId = organizationId,
) {
  return {
    id,
    organizationId: orgId,
    email,
    firstName: 'Ada',
    lastName: 'López',
    identificationDocument: document,
    birthDate: null,
    phone: null,
    invitationStatus: 'pending' as const,
    roles,
  }
}

const teacher = pendingPerson(
  '497f515e-7359-423a-bacb-d06037b8c2c1',
  'profesora@atempo.test',
  ['teacher'],
  '87654321B',
)
const student = pendingPerson(
  '497f515e-7359-423a-bacb-d06037b8c2c2',
  'alumna@atempo.test',
  ['student'],
  '11223344C',
)
const otherOrganizationStudent = pendingPerson(
  '497f515e-7359-423a-bacb-d06037b8c2c3',
  'otra@atempo.test',
  ['student'],
  '11111111H',
  otherOrganizationId,
)
const administrator = pendingPerson(
  '497f515e-7359-423a-bacb-d06037b8c2c4',
  'admin@atempo.test',
  ['organization_admin'],
  '12345678A',
)

function testDirectory(
  people: AdminDirectoryState['people'],
  saveFailure?: AppError,
) {
  let revision = 0
  let state: AdminDirectoryState = {
    version: 2,
    organizations: [
      { id: organizationId, name: 'Academia A', taxId: 'B87654321' },
      { id: otherOrganizationId, name: 'Academia B', taxId: 'A12345678' },
    ],
    people,
    courses: [],
    enrollments: [],
    planningCourses: [],
    sessions: [],
  }
  const commits: AdminDirectoryPatch[] = []
  const store: AdminDirectoryStore = {
    read: async () => ok({ revision, state }),
    save: async (patch) => {
      if (saveFailure) return err(saveFailure)
      if (patch.revision !== revision) return ok(false)
      const upserts = patch.changes.upserts?.people ?? []
      const byId = new Map(state.people.map((row) => [row.id, row]))
      for (const row of upserts) byId.set(row.id, row)
      state = { ...state, people: [...byId.values()] }
      revision++
      commits.push(patch)
      return ok(true)
    },
  }
  const sdk = createSdk({
    adminState: store,
    readPostgresApiUrl: () => 'http://api-postgresql.test',
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 'ok' }),
    }),
  })
  return { sdk, store, commits, people: () => state.people }
}

describe('activateVerifiedPerson', () => {
  it.each([teacher, student])(
    'activa la ficha pendiente de $roles y conserva sus datos',
    async (pending) => {
      const { sdk, commits } = testDirectory([pending, administrator])
      const result = await sdk.activateVerifiedPerson({ email: pending.email })
      expect(result).toEqual({
        ok: true,
        value: {
          email: pending.email,
          person: { ...pending, invitationStatus: 'active' },
        },
      })
      expect(commits).toHaveLength(1)
    },
  )

  it('normaliza mayúsculas y espacios del correo', async () => {
    const { sdk } = testDirectory([teacher])
    const result = await sdk.activateVerifiedPerson({
      email: '  Profesora@aTempo.TEST ',
    })
    expect(result).toMatchObject({
      ok: true,
      value: { person: { id: teacher.id, invitationStatus: 'active' } },
    })
  })

  it('es idempotente: repetir devuelve la misma ficha sin escribir', async () => {
    const { sdk, commits } = testDirectory([student])
    const first = await sdk.activateVerifiedPerson({ email: student.email })
    const second = await sdk.activateVerifiedPerson({ email: student.email })
    expect(second).toEqual(first)
    expect(commits).toHaveLength(1)
  })

  it('no cambia nada sin ficha para el correo', async () => {
    const { sdk, commits } = testDirectory([student])
    const result = await sdk.activateVerifiedPerson({
      email: 'otra-persona@atempo.test',
    })
    expect(result).toMatchObject({ ok: true, value: { person: null } })
    expect(commits).toHaveLength(0)
  })

  it('no activa una ficha pendiente con un rol que no es de invitación', async () => {
    const pendingAdmin = { ...administrator }
    const { sdk, commits } = testDirectory([pendingAdmin])
    const result = await sdk.activateVerifiedPerson({
      email: pendingAdmin.email,
    })
    expect(result).toMatchObject({ ok: true, value: { person: null } })
    expect(commits).toHaveLength(0)
  })

  it('solo cambia la ficha de la identidad, no las de otras organizaciones', async () => {
    const { sdk, people } = testDirectory([student, otherOrganizationStudent])
    await sdk.activateVerifiedPerson({ email: student.email })
    const byId = new Map(people().map((person) => [person.id, person]))
    expect(byId.get(student.id)?.invitationStatus).toBe('active')
    expect(byId.get(otherOrganizationStudent.id)?.invitationStatus).toBe(
      'pending',
    )
  })

  it('reintenta tras un conflicto de revisión y deja una sola ficha activa', async () => {
    const { sdk, people, commits } = testDirectory([student])
    const results = await Promise.all([
      sdk.activateVerifiedPerson({ email: student.email }),
      sdk.activateVerifiedPerson({ email: student.email }),
    ])
    expect(results.every((result) => result.ok)).toBe(true)
    expect(commits).toHaveLength(1)
    expect(people().filter(({ email }) => email === student.email)).toEqual([
      { ...student, invitationStatus: 'active' },
    ])
  })

  it('devuelve el error de persistencia y deja la ficha pendiente', async () => {
    const failure = new AppError('PERSISTENCE', 'No se pudo guardar.')
    const { sdk, people } = testDirectory([student], failure)
    const result = await sdk.activateVerifiedPerson({ email: student.email })
    expect(result).toEqual(err(failure))
    expect(people()[0].invitationStatus).toBe('pending')
  })
})
