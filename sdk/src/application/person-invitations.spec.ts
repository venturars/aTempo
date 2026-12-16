import { createHash } from 'node:crypto'
import { createSdk } from '../composition/create-sdk'
import type {
  AdminDirectoryPatch,
  AdminDirectoryState,
  AdminDirectoryStore,
} from '../domain/admin-directory-state'
import type { PersonRole } from '../domain/person-role'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

const organizationId = '497f515e-7359-423a-bacb-d06037b8c2bd'
const otherOrganizationId = '497f515e-7359-423a-bacb-d06037b8c2be'
const adminEmail = 'admin@atempo.test'
const otherAdminEmail = 'other-admin@atempo.test'
const startTime = Date.parse('2026-12-16T17:00:00.000Z')
const expiresAt = '2026-12-18T17:00:00.000Z'

const student = {
  organizationId,
  actorEmail: adminEmail,
  email: 'alumna@atempo.test',
  firstName: 'Ada',
  lastName: 'López',
  identificationDocument: '11223344C',
  role: 'student' as const,
}
const teacher = {
  ...student,
  email: 'profesora@atempo.test',
  firstName: 'Lucía',
  lastName: 'García',
  identificationDocument: '87654321B',
  role: 'teacher' as const,
}

const firstOrganization = {
  id: organizationId,
  name: 'Academia A',
  taxId: 'B87654321',
}
const otherOrganization = {
  id: otherOrganizationId,
  name: 'Academia B',
  taxId: 'A12345678',
}
const administrator = {
  id: '497f515e-7359-423a-bacb-d06037b8c2bf',
  organizationId,
  email: adminEmail,
  firstName: 'Rosa',
  lastName: 'Pérez',
  identificationDocument: '12345678A',
  birthDate: null,
  phone: null,
  invitationStatus: 'active' as const,
  roles: ['organization_admin'] as PersonRole[],
}
const legacyStudent = {
  ...administrator,
  id: '497f515e-7359-423a-bacb-d06037b8c2c1',
  email: student.email,
  identificationDocument: student.identificationDocument,
  invitationStatus: 'pending' as const,
  roles: ['student'] as PersonRole[],
}

function takeValue<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

function upsert<T extends { id: string }>(rows: T[], additions: T[] = []): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  for (const row of additions) byId.set(row.id, row)
  return [...byId.values()]
}

function testDirectory(extraPeople: AdminDirectoryState['people'] = []) {
  let revision = 0
  let state: AdminDirectoryState = {
    version: 2,
    organizations: [firstOrganization, otherOrganization],
    people: [
      administrator,
      {
        ...administrator,
        id: '497f515e-7359-423a-bacb-d06037b8c2c0',
        organizationId: otherOrganizationId,
        identificationDocument: '11111111C',
        email: otherAdminEmail,
      },
      ...extraPeople,
    ],
    courses: [],
    enrollments: [],
    planningCourses: [],
    sessions: [],
  }
  const submissions: AdminDirectoryPatch[] = []
  const commits: AdminDirectoryPatch[] = []
  const store: AdminDirectoryStore = {
    read: async () => ok({ revision, state }),
    save: async (patch) => {
      submissions.push(patch)
      if (patch.revision !== revision) return ok(false)
      const changes = patch.changes.upserts
      state = {
        ...state,
        people: upsert(state.people, changes?.people),
        planningCourses: upsert(
          state.planningCourses,
          changes?.planningCourses,
        ),
      }
      revision++
      commits.push(patch)
      return ok(true)
    },
  }
  let now = startTime
  const newSdk = (adminState = store) =>
    createSdk({
      adminState,
      invitationClock: () => now,
      readPostgresApiUrl: () => 'http://api-postgresql.test',
      fetch: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok' }),
      }),
    })
  return {
    store,
    newSdk,
    sdk: newSdk(),
    submissions,
    commits,
    setTime: (time: number) => {
      now = time
    },
  }
}

function redeem(token: string, actorEmail = student.email) {
  return { token, actorEmail }
}

describe('invitaciones de personas', () => {
  it('rechaza la preparación persistente antes de guardar y permite emitir después', async () => {
    const { sdk, store, commits } = testDirectory()
    const before = takeValue(await store.read())
    expect(await sdk.invitePerson(student)).toMatchObject({
      ok: false,
      error: { code: 'CONFIGURATION' },
    })
    expect(await store.read()).toEqual(ok(before))
    expect(commits).toHaveLength(0)
    expect((await sdk.issuePersonInvitation(student)).ok).toBe(true)
  })

  it('emite enlaces distintos para alumno y profesor y solo almacena sus huellas', async () => {
    const { sdk, commits, store } = testDirectory()
    const invitations = [
      takeValue(
        await sdk.issuePersonInvitation({
          ...student,
          email: ' ALUMNA@atempo.test ',
        }),
      ),
      takeValue(await sdk.issuePersonInvitation(teacher)),
    ]
    expect(invitations[0]!.token).not.toBe(invitations[1]!.token)
    expect(commits).toHaveLength(2)
    for (const { person, token, expiresAt: expiry } of invitations) {
      expect(token).toMatch(/^[a-zA-Z0-9_-]{43}$/)
      expect(expiry).toBe(expiresAt)
      expect(person).not.toHaveProperty('invitation')
      expect(person).toMatchObject({
        organizationId,
        invitationStatus: 'pending',
      })
      const saved = takeValue(await store.read()).state?.people.find(
        ({ id }) => id === person.id,
      )
      expect(saved).toMatchObject({
        ...person,
        invitation: {
          tokenDigest: createHash('sha256').update(token).digest('hex'),
          role: person.roles[0],
          email: person.email,
          expiresAt,
          consumedAt: null,
        },
      })
      expect(JSON.stringify(saved)).not.toContain(token)
    }
    const people = takeValue(await sdk.listPeople({ organizationId }))
    expect(people).toEqual([
      administrator,
      ...invitations.map(({ person }) => person),
    ])
    expect(invitations.map(({ person }) => person.roles)).toEqual([
      ['student'],
      ['teacher'],
    ])
    expect(invitations[0]!.person.email).toBe(student.email)
  })

  it('rechaza administrar otra organización y un correo ocupado sin identificar su organización', async () => {
    const { sdk, submissions } = testDirectory()
    expect(
      await sdk.issuePersonInvitation({
        ...student,
        organizationId: otherOrganizationId,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    })
    expect(
      await sdk.issuePersonInvitation({
        ...student,
        actorEmail: student.email,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    })
    const occupied = await sdk.issuePersonInvitation({
      ...student,
      email: ' OTHER-ADMIN@atempo.test ',
    })
    expect(occupied).toMatchObject({ ok: false, error: { code: 'CONFLICT' } })
    if (!occupied.ok) {
      expect(occupied.error.message).toMatch(/correo/i)
      expect(occupied.error.message).not.toContain(otherOrganization.name)
      expect(occupied.error.message).not.toContain(otherOrganizationId)
    }
    expect(submissions).toHaveLength(0)
  })

  it('mantiene la ficha pendiente fuera de la sesión hasta canjearla y permite asignar ambos roles', async () => {
    const { sdk, newSdk, store } = testDirectory()
    const invitedStudent = takeValue(await sdk.issuePersonInvitation(student))
    const invitedTeacher = takeValue(await sdk.issuePersonInvitation(teacher))
    const schedule = {
      actorEmail: student.email,
      date: '2026-12-17',
      time: '09:00',
    }

    expect(
      takeValue(await sdk.afterAuth({ email: student.email })).person,
    ).toBeNull()
    expect(
      takeValue(await sdk.afterAuth({ email: teacher.email })).person,
    ).toBeNull()
    expect(takeValue(await sdk.listRosterStudents(undefined))).toEqual([
      invitedStudent.person,
    ])
    expect(await sdk.getNextScheduledSession(schedule)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    })

    const activeStudent = takeValue(
      await sdk.redeemPersonInvitation(
        redeem(invitedStudent.token, ' ALUMNA@atempo.test '),
      ),
    )
    const activeTeacher = takeValue(
      await sdk.redeemPersonInvitation(
        redeem(invitedTeacher.token, teacher.email),
      ),
    )
    const reopened = newSdk()

    expect(activeStudent).toEqual({
      ...invitedStudent.person,
      invitationStatus: 'active',
    })
    expect(activeTeacher).toEqual({
      ...invitedTeacher.person,
      invitationStatus: 'active',
    })
    expect(
      takeValue(await reopened.afterAuth({ email: student.email })).person,
    ).toEqual(activeStudent)
    expect(
      takeValue(await reopened.afterAuth({ email: teacher.email })).person,
    ).toEqual(activeTeacher)
    expect(takeValue(await reopened.listRosterStudents(undefined))).toEqual([
      activeStudent,
    ])
    expect(
      takeValue(await reopened.getNextScheduledSession(schedule)),
    ).toBeNull()
    expect(takeValue(await store.read()).state).toMatchObject({
      enrollments: [],
      planningCourses: [],
    })

    const assignments = {
      name: 'Prácticas',
      teacherId: activeTeacher.id,
      studentIds: [activeStudent.id],
    }
    expect(
      await reopened.createPlanningCourse({
        ...assignments,
        actorEmail: otherAdminEmail,
        organizationId: otherOrganizationId,
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } })
    expect(
      takeValue(
        await reopened.createPlanningCourse({
          ...assignments,
          actorEmail: adminEmail,
          organizationId,
        }),
      ),
    ).toMatchObject({ ...assignments, organizationId })
  })

  it('confirma un solo canje cuando dos clientes compiten por la misma revisión', async () => {
    const { sdk, newSdk, commits, submissions, store } = testDirectory()
    const { person, token } = takeValue(
      await sdk.issuePersonInvitation(student),
    )
    const results = await Promise.all([
      sdk.redeemPersonInvitation(redeem(token)),
      newSdk().redeemPersonInvitation(redeem(token)),
    ])

    expect(results.filter(({ ok }) => ok)).toEqual([
      { ok: true, value: { ...person, invitationStatus: 'active' } },
    ])
    expect(results.filter(({ ok }) => !ok)).toMatchObject([
      {
        ok: false,
        error: { code: 'CONFLICT', reason: 'INVITATION_ALREADY_USED' },
      },
    ])
    expect(submissions.map(({ revision }) => revision)).toEqual([0, 1, 1])
    expect(commits[1]!.changes.upserts?.people).toMatchObject([
      {
        id: person.id,
        invitationStatus: 'active',
        invitation: { consumedAt: new Date(startTime).toISOString() },
      },
    ])
    expect(takeValue(await store.read()).revision).toBe(2)
  })

  it('rechaza forma inválida, huella desconocida y destinatario distinto sin escribir', async () => {
    const { sdk, submissions } = testDirectory()
    const { person, token } = takeValue(
      await sdk.issuePersonInvitation(student),
    )

    expect(
      await sdk.redeemPersonInvitation(redeem('incompleto')),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } })
    expect(
      await sdk.redeemPersonInvitation(redeem('0'.repeat(43))),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })
    expect(
      await sdk.redeemPersonInvitation(redeem(token, teacher.email)),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(takeValue(await sdk.getPerson({ personId: person.id }))).toEqual(
      person,
    )
    expect(submissions).toHaveLength(1)
  })

  it('acepta hasta un milisegundo antes del vencimiento y rechaza desde ese instante', async () => {
    const { sdk, setTime, commits } = testDirectory()
    const first = takeValue(await sdk.issuePersonInvitation(student))
    const second = takeValue(await sdk.issuePersonInvitation(teacher))
    setTime(Date.parse(expiresAt) - 1)
    expect(
      takeValue(await sdk.redeemPersonInvitation(redeem(first.token)))
        .invitationStatus,
    ).toBe('active')
    setTime(Date.parse(expiresAt))
    expect(
      await sdk.redeemPersonInvitation(redeem(second.token, teacher.email)),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', reason: 'INVITATION_EXPIRED' },
    })
    expect(
      takeValue(await sdk.getPerson({ personId: second.person.id })),
    ).toEqual(second.person)
    expect(commits).toHaveLength(3)
  })

  it('reanuda una ficha antigua, invalida el enlace sustituido y rechaza reemitir una ficha activa', async () => {
    const { sdk, commits, store } = testDirectory([legacyStudent])
    const input = {
      organizationId,
      actorEmail: adminEmail,
      personId: legacyStudent.id,
    }
    const first = takeValue(await sdk.reissuePersonInvitation(input))
    const latest = takeValue(await sdk.reissuePersonInvitation(input))
    expect(first.person).toEqual(legacyStudent)
    expect(latest.person).toEqual(legacyStudent)
    expect(latest.token).not.toBe(first.token)
    expect(await sdk.redeemPersonInvitation(redeem(first.token))).toMatchObject(
      { ok: false, error: { code: 'NOT_FOUND' } },
    )
    expect(
      takeValue(await sdk.redeemPersonInvitation(redeem(latest.token))),
    ).toEqual({ ...legacyStudent, invitationStatus: 'active' })
    expect(await sdk.reissuePersonInvitation(input)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    })
    expect(takeValue(await store.read()).state?.people).toHaveLength(3)
    expect(commits).toHaveLength(3)
  })

  it('conserva el enlace al editar el contacto o normalizar el mismo correo', async () => {
    const { sdk } = testDirectory()
    const { person, token } = takeValue(
      await sdk.issuePersonInvitation(student),
    )
    const contact = {
      personId: person.id,
      email: ' ALUMNA@atempo.test ',
      phone: '+34600123456',
      invitationStatus: 'active',
    }
    const edited = takeValue(await sdk.patchPerson(contact))
    expect(edited.invitationStatus).toBe('pending')
    expect(takeValue(await sdk.redeemPersonInvitation(redeem(token)))).toEqual({
      ...edited,
      invitationStatus: 'active',
    })
  })

  it('revoca los enlaces cuando cambia el correo o el rol de la ficha', async () => {
    const { sdk } = testDirectory()
    const first = takeValue(await sdk.issuePersonInvitation(teacher))
    const input = {
      organizationId,
      actorEmail: adminEmail,
      personId: first.person.id,
    }

    const changedEmail = takeValue(
      await sdk.patchPerson({
        personId: input.personId,
        email: 'nueva@atempo.test',
      }),
    )
    expect(changedEmail.invitationStatus).toBe('pending')
    expect(
      await sdk.redeemPersonInvitation(redeem(first.token, teacher.email)),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })

    const second = takeValue(await sdk.reissuePersonInvitation(input))
    const changedRole = takeValue(
      await sdk.patchPerson({ personId: input.personId, roles: ['student'] }),
    )
    expect(changedRole.invitationStatus).toBe('pending')
    expect(
      await sdk.redeemPersonInvitation(
        redeem(second.token, changedEmail.email),
      ),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })

    const third = takeValue(await sdk.reissuePersonInvitation(input))
    expect(
      takeValue(
        await sdk.redeemPersonInvitation(
          redeem(third.token, changedEmail.email),
        ),
      ),
    ).toEqual({
      ...changedRole,
      invitationStatus: 'active',
    })
  })

  it('no entrega un enlace ni confirma un canje si el almacén rechaza la escritura', async () => {
    const { sdk, newSdk, store } = testDirectory()
    const failed = newSdk({
      read: store.read,
      save: async () =>
        err(new AppError('PERSISTENCE', 'No se pudo confirmar la revisión.')),
    })

    expect(await failed.issuePersonInvitation(student)).toMatchObject({
      ok: false,
      error: { code: 'PERSISTENCE' },
    })
    expect(takeValue(await sdk.listPeople({ organizationId }))).toEqual([
      administrator,
    ])
    const { person, token } = takeValue(
      await sdk.issuePersonInvitation(student),
    )
    expect(await failed.redeemPersonInvitation(redeem(token))).toMatchObject({
      ok: false,
      error: { code: 'PERSISTENCE' },
    })
    expect(takeValue(await sdk.getPerson({ personId: person.id }))).toEqual(
      person,
    )
    expect(
      takeValue(await sdk.redeemPersonInvitation(redeem(token)))
        .invitationStatus,
    ).toBe('active')
  })
})
