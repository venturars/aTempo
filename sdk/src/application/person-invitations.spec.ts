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
        people: upsert(state.people, changes?.people).filter(
          ({ id }) => !patch.changes.deletes?.people?.includes(id),
        ),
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

describe('envío de invitaciones de personas', () => {
  const administrativeList = {
    organizationId,
    includeInvitationDelivery: true,
  }
  const retryHistorical = {
    organizationId,
    actorEmail: adminEmail,
    personId: legacyStudent.id,
    reserveDelivery: true,
  }

  it('reserva el envío y la huella en la misma revisión y proyecta solo su estado', async () => {
    const { sdk, newSdk, store, commits } = testDirectory()
    const issued = takeValue(
      await sdk.issuePersonInvitation({ ...teacher, reserveDelivery: true }),
    )
    const { id, reservedUntil } = issued.deliveryAttempt!
    const saved = takeValue(await store.read()).state?.people.find(
      (person) => person.id === issued.person.id,
    )
    expect(commits).toHaveLength(1)
    expect(saved?.invitation).toEqual({
      tokenDigest: createHash('sha256').update(issued.token).digest('hex'),
      role: 'teacher',
      email: teacher.email,
      expiresAt,
      consumedAt: null,
      delivery: { attemptId: id, status: 'sending', reservedUntil },
    })
    expect(JSON.stringify(saved)).not.toContain(issued.token)

    const reopened = newSdk()
    const person = takeValue(
      await reopened.getPerson({ personId: issued.person.id }),
    )
    expect(takeValue(await reopened.listPeople({ organizationId }))).toEqual([
      administrator,
      person,
    ])
    expect(takeValue(await reopened.listPeople(administrativeList))).toEqual([
      administrator,
      {
        ...person,
        invitationDeliveryStatus: 'sending',
        invitationExpired: false,
      },
    ])
    expect(JSON.stringify(person)).not.toContain(id)
    expect(person).not.toHaveProperty('invitation')
    expect(person).not.toHaveProperty('invitationDeliveryStatus')
  })

  it('reserva un solo envío concurrente de una ficha histórica y conserva el envío confirmado', async () => {
    const { sdk, newSdk, submissions, commits } = testDirectory([legacyStudent])
    expect(takeValue(await sdk.listPeople(administrativeList))[1]).toEqual({
      ...legacyStudent,
      invitationDeliveryStatus: 'unsent',
    })
    const attempts = await Promise.all([
      sdk.reissuePersonInvitation(retryHistorical),
      newSdk().reissuePersonInvitation(retryHistorical),
    ])
    const winner = takeValue(attempts.find(({ ok }) => ok)!)
    expect(attempts.filter(({ ok }) => ok)).toHaveLength(1)
    expect(attempts.filter(({ ok }) => !ok)).toMatchObject([
      { ok: false, error: { code: 'CONFLICT' } },
    ])
    expect(submissions.map(({ revision }) => revision)).toEqual([0, 0])
    expect(commits).toHaveLength(1)
    const completion = {
      ...retryHistorical,
      attemptId: winner.deliveryAttempt!.id,
      status: 'sent' as const,
    }

    const reopened = newSdk()
    const sentPerson = {
      ...legacyStudent,
      invitationDeliveryStatus: 'sent',
      invitationExpired: false,
    }
    expect(
      takeValue(await reopened.completePersonInvitationDelivery(completion)),
    ).toEqual(sentPerson)
    expect(
      takeValue(await sdk.completePersonInvitationDelivery(completion)),
    ).toEqual(sentPerson)
    expect(
      takeValue(
        await sdk.completePersonInvitationDelivery({
          ...completion,
          status: 'failed',
        }),
      ),
    ).toBeNull()
    expect(
      await reopened.reissuePersonInvitation(retryHistorical),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } })
    expect(takeValue(await reopened.listPeople(administrativeList))).toEqual([
      administrator,
      sentPerson,
    ])
    expect(commits).toHaveLength(2)
    expect(
      takeValue(await sdk.redeemPersonInvitation(redeem(winner.token))).id,
    ).toBe(legacyStudent.id)
  })

  it('renueva un enlace enviado justo al vencer y reserva una sola entrega', async () => {
    const { sdk, newSdk, setTime, commits } = testDirectory([legacyStudent])
    const issued = takeValue(await sdk.reissuePersonInvitation(retryHistorical))
    takeValue(
      await sdk.completePersonInvitationDelivery({
        ...retryHistorical,
        attemptId: issued.deliveryAttempt!.id,
        status: 'sent',
      }),
    )

    const deadline = Date.parse(issued.expiresAt)
    setTime(deadline - 1)
    expect(takeValue(await sdk.listPeople(administrativeList))[1]).toEqual({
      ...legacyStudent,
      invitationDeliveryStatus: 'sent',
      invitationExpired: false,
    })
    expect(await sdk.reissuePersonInvitation(retryHistorical)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    })
    expect(commits).toHaveLength(2)

    setTime(deadline)
    expect(takeValue(await sdk.listPeople(administrativeList))[1]).toEqual({
      ...legacyStudent,
      invitationDeliveryStatus: 'sent',
      invitationExpired: true,
    })
    expect(
      await sdk.redeemPersonInvitation(redeem(issued.token)),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', reason: 'INVITATION_EXPIRED' },
    })
    const attempts = await Promise.all([
      sdk.reissuePersonInvitation(retryHistorical),
      newSdk().reissuePersonInvitation(retryHistorical),
    ])
    const winner = takeValue(attempts.find(({ ok }) => ok)!)
    expect(attempts.filter(({ ok }) => !ok)).toMatchObject([
      { ok: false, error: { code: 'CONFLICT' } },
    ])
    expect(commits).toHaveLength(3)
    expect(winner.person).toEqual({
      ...legacyStudent,
      invitationDeliveryStatus: 'sending',
      invitationExpired: false,
    })
    expect(winner.expiresAt).toBe('2026-12-20T17:00:00.000Z')
    expect(winner.token).not.toBe(issued.token)
    expect(
      await sdk.redeemPersonInvitation(redeem(issued.token)),
    ).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    })
    expect(
      takeValue(await sdk.redeemPersonInvitation(redeem(winner.token))),
    ).toEqual({
      ...legacyStudent,
      invitationStatus: 'active',
    })
  })

  it('recupera un fallo en la misma ficha con un enlace nuevo de 48 horas', async () => {
    const { sdk, newSdk, setTime } = testDirectory([legacyStudent])
    const failed = takeValue(await sdk.reissuePersonInvitation(retryHistorical))
    const completion = {
      ...retryHistorical,
      attemptId: failed.deliveryAttempt!.id,
      status: 'failed' as const,
    }
    takeValue(await sdk.completePersonInvitationDelivery(completion))
    const reopened = newSdk()
    expect(takeValue(await reopened.listPeople(administrativeList))[1]).toEqual(
      {
        ...legacyStudent,
        invitationDeliveryStatus: 'failed',
        invitationExpired: false,
      },
    )

    setTime(startTime + 1_000)
    const next = takeValue(
      await reopened.reissuePersonInvitation(retryHistorical),
    )
    expect(next.person).toEqual({
      ...legacyStudent,
      invitationDeliveryStatus: 'sending',
      invitationExpired: false,
    })
    expect(next.expiresAt).toBe('2026-12-18T17:00:01.000Z')
    expect(next.token).not.toBe(failed.token)
    expect(next.deliveryAttempt?.id).not.toBe(completion.attemptId)
    expect(
      await reopened.redeemPersonInvitation(redeem(failed.token)),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })
    expect(
      takeValue(await reopened.redeemPersonInvitation(redeem(next.token))).id,
    ).toBe(legacyStudent.id)
  })

  it('descarta el resultado anterior si una nueva reserva gana la revisión', async () => {
    const { sdk, newSdk, store, setTime, submissions, commits } = testDirectory(
      [legacyStudent],
    )
    const first = takeValue(await sdk.reissuePersonInvitation(retryHistorical))
    const { id, reservedUntil } = first.deliveryAttempt!
    setTime(Date.parse(reservedUntil) - 1)
    expect(await sdk.reissuePersonInvitation(retryHistorical)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    })
    setTime(Date.parse(reservedUntil))
    expect(
      takeValue(await newSdk().listPeople(administrativeList))[1]
        ?.invitationDeliveryStatus,
    ).toBe('failed')

    const delayedCompletion = newSdk({
      read: store.read,
      save: async (patch) => {
        takeValue(await sdk.reissuePersonInvitation(retryHistorical))
        return store.save(patch)
      },
    })
    expect(
      takeValue(
        await delayedCompletion.completePersonInvitationDelivery({
          ...retryHistorical,
          attemptId: id,
          status: 'sent',
        }),
      ),
    ).toBeNull()
    expect(submissions.map(({ revision }) => revision)).toEqual([0, 1, 1])
    expect(commits).toHaveLength(2)
    expect(takeValue(await sdk.listPeople(administrativeList))[1]).toEqual({
      ...legacyStudent,
      invitationDeliveryStatus: 'sending',
      invitationExpired: false,
    })
    expect(await sdk.redeemPersonInvitation(redeem(first.token))).toMatchObject(
      {
        ok: false,
        error: { code: 'NOT_FOUND' },
      },
    )
  })

  it('conserva el envío al editar el contacto y lo revoca al cambiar correo o rol', async () => {
    const historicalTeacher = {
      ...legacyStudent,
      email: teacher.email,
      roles: ['teacher'] as PersonRole[],
    }
    const { sdk } = testDirectory([historicalTeacher])
    const patch = {
      personId: legacyStudent.id,
      includeInvitationDelivery: true,
    }
    const first = takeValue(await sdk.reissuePersonInvitation(retryHistorical))
    expect(
      takeValue(
        await sdk.patchPerson({
          ...patch,
          email: ' PROFESORA@atempo.test ',
          phone: '+34600123456',
        }),
      ).invitationDeliveryStatus,
    ).toBe('sending')
    expect(
      takeValue(
        await sdk.completePersonInvitationDelivery({
          ...retryHistorical,
          attemptId: first.deliveryAttempt!.id,
          status: 'sent',
        }),
      )?.invitationDeliveryStatus,
    ).toBe('sent')
    expect(
      takeValue(await sdk.patchPerson({ ...patch, phone: '+34600123457' }))
        .invitationDeliveryStatus,
    ).toBe('sent')
    expect(
      takeValue(await sdk.patchPerson({ ...patch, email: 'nueva@atempo.test' }))
        .invitationDeliveryStatus,
    ).toBe('unsent')
    expect(
      await sdk.redeemPersonInvitation(redeem(first.token, teacher.email)),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })

    const second = takeValue(await sdk.reissuePersonInvitation(retryHistorical))
    expect(
      takeValue(await sdk.patchPerson({ ...patch, roles: ['student'] })),
    ).toMatchObject({
      roles: ['student'],
      invitationDeliveryStatus: 'unsent',
    })
    expect(
      takeValue(
        await sdk.completePersonInvitationDelivery({
          ...retryHistorical,
          attemptId: second.deliveryAttempt!.id,
          status: 'sent',
        }),
      ),
    ).toBeNull()
  })

  it('ignora el resultado tardío al activarse o borrarse la ficha', async () => {
    const { sdk, commits } = testDirectory()
    const studentInvitation = takeValue(
      await sdk.issuePersonInvitation({ ...student, reserveDelivery: true }),
    )
    const teacherInvitation = takeValue(
      await sdk.issuePersonInvitation({ ...teacher, reserveDelivery: true }),
    )
    const active = takeValue(
      await sdk.redeemPersonInvitation(redeem(studentInvitation.token)),
    )
    takeValue(await sdk.deletePerson({ personId: teacherInvitation.person.id }))
    for (const invitation of [studentInvitation, teacherInvitation]) {
      expect(
        takeValue(
          await sdk.completePersonInvitationDelivery({
            organizationId,
            actorEmail: adminEmail,
            personId: invitation.person.id,
            attemptId: invitation.deliveryAttempt!.id,
            status: 'sent',
          }),
        ),
      ).toBeNull()
    }
    expect(takeValue(await sdk.listPeople(administrativeList))).toEqual([
      administrator,
      active,
    ])
    expect(active).not.toHaveProperty('invitationDeliveryStatus')
    expect(commits).toHaveLength(4)
  })
})
