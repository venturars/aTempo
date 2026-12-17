import { AppError } from '../shared/app-error'
import { createSdk } from '../composition/create-sdk'
import { fixedAssignedCourseCount } from '../domain/assigned-course-count'
import type {
  AdminDirectoryState,
  AdminDirectoryStore,
} from '../domain/admin-directory-state'
import { err, ok } from '../shared/result'

const admin = {
  name: 'Neoland',
  taxId: 'b-87.654.321',
  firstName: 'Ventura',
  lastName: 'Rodríguez',
  identificationDocument: '12345678-a',
  email: '  Profesor@aTempo.TEST ',
}

const teacher = {
  firstName: 'Lucía',
  lastName: 'García',
  identificationDocument: '87654321B',
  email: 'lucia@neoland.example',
  role: 'teacher' as const,
}

describe('organization directory', () => {
  it('recovers the same durable attempt after a committed response is lost, without adopting other inputs', async () => {
    let revision = 0
    let state: AdminDirectoryState | null = null
    let loseResponse = true
    let failBeforeSaving = true
    const store: AdminDirectoryStore = {
      read: async () => ok({ revision, state }),
      save: async (patch) => {
        if (patch.revision !== revision) return ok(false)
        if (failBeforeSaving) {
          failBeforeSaving = false
          return err(new AppError('PERSISTENCE', 'Unavailable'))
        }
        state = {
          version: 2,
          organizations:
            patch.changes.upserts?.organizations ?? state?.organizations ?? [],
          people: patch.changes.upserts?.people ?? state?.people ?? [],
          courses: [],
          enrollments: [],
          planningCourses: [],
          sessions: [],
        }
        revision++
        if (loseResponse) {
          loseResponse = false
          return err(new AppError('PERSISTENCE', 'Response lost'))
        }
        return ok(true)
      },
    }
    const idempotency = {
      key: '98b87496-7401-41c5-8629-ec29d3ecc21a',
      actorId: 'auth0|one',
      actorEmail: 'profesor@atempo.test',
    }
    const command = { ...admin, idempotency }
    expect(
      (await createSdk({ adminState: store }).createOrganization(command)).ok,
    ).toBe(false)
    expect(revision).toBe(0)
    const reopened = createSdk({ adminState: store })
    expect((await reopened.createOrganization(command)).ok).toBe(false)
    expect(revision).toBe(1)
    const result = await reopened.createOrganization(command)
    expect(result.ok).toBe(true)
    expect(revision).toBe(1)
    expect(
      (await reopened.createOrganization({ ...command, name: 'Another name' }))
        .ok,
    ).toBe(false)
    expect(
      (
        await reopened.createOrganization({
          ...command,
          idempotency: { ...idempotency, actorId: 'auth0|two' },
        })
      ).ok,
    ).toBe(false)
    expect(revision).toBe(1)
    if (state !== null) {
      const incomplete: AdminDirectoryState = {
        ...(state as AdminDirectoryState),
        people: [],
      }
      state = incomplete
    }
    expect((await reopened.createOrganization(command)).ok).toBe(false)
    expect(revision).toBe(1)
  })

  it('recognizes a previously committed attempt created with the client key', async () => {
    const sdk = createSdk()
    const previousKey = '98b87496-7401-41c5-8629-ec29d3ecc21a'
    const currentKey = 'a8b87496-7401-41c5-8629-ec29d3ecc21a'
    const actor = { actorId: 'auth0|one', actorEmail: 'profesor@atempo.test' }
    const previous = await sdk.createOrganization({
      ...admin,
      idempotency: { ...actor, key: previousKey },
    })
    const recovered = await sdk.createOrganization({
      ...admin,
      idempotency: { ...actor, key: currentKey, previousKey },
    })
    expect(previous.ok).toBe(true)
    expect(recovered).toEqual(previous)
    expect(sdk.persons.size()).toBe(1)
    const different = await sdk.createOrganization({
      ...admin,
      name: 'Different',
      idempotency: { ...actor, key: currentKey, previousKey },
    })
    expect(different.ok).toBe(false)
  })

  it('serializes overlapping attempts and rejects a different payload', async () => {
    const sdk = createSdk()
    const idempotency = {
      key: '98b87496-7401-41c5-8629-ec29d3ecc21a',
      actorId: 'auth0|one',
      actorEmail: 'profesor@atempo.test',
    }
    const [first, different] = await Promise.all([
      sdk.createOrganization({ ...admin, idempotency }),
      sdk.createOrganization({ ...admin, name: 'Different', idempotency }),
    ])
    expect(first.ok).toBe(true)
    expect(different.ok).toBe(false)
    expect(sdk.persons.size()).toBe(1)
  })

  it('resolves simultaneous same-attempt writes through shared revision checks', async () => {
    let revision = 0
    let state: AdminDirectoryState | null = null
    let collisions = 0
    const store: AdminDirectoryStore = {
      read: async () => ok({ revision, state }),
      save: async (patch) => {
        if (patch.revision !== revision) {
          collisions++
          return ok(false)
        }
        state = {
          version: 2,
          organizations: patch.changes.upserts?.organizations ?? [],
          people: patch.changes.upserts?.people ?? [],
          courses: [],
          enrollments: [],
          planningCourses: [],
          sessions: [],
        }
        revision++
        return ok(true)
      },
    }
    const command = {
      ...admin,
      idempotency: {
        key: '98b87496-7401-41c5-8629-ec29d3ecc21a',
        actorId: 'auth0|one',
        actorEmail: 'profesor@atempo.test',
      },
    }
    const [first, second] = await Promise.all([
      createSdk({ adminState: store }).createOrganization(command),
      createSdk({ adminState: store }).createOrganization(command),
    ])
    expect(first.ok).toBe(true)
    expect(second).toEqual(first)
    expect(collisions).toBe(1)
    expect(revision).toBe(1)
  })

  it('creates an organization and its admin without Auth0', async () => {
    const sdk = createSdk()

    const result = await sdk.createOrganization(admin)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.organization).toMatchObject({
      name: 'Neoland',
      taxId: 'B87654321',
    })
    expect(result.value.person).toMatchObject({
      email: 'profesor@atempo.test',
      identificationDocument: '12345678A',
      roles: ['organization_admin'],
      invitationStatus: 'active',
      organizationId: result.value.organization.id,
    })
    expect(sdk.persons.size()).toBe(1)
  })

  it('rejects duplicate tax_id, document or email without writing', async () => {
    const sdk = createSdk()
    const first = await sdk.createOrganization(admin)
    expect(first.ok).toBe(true)

    const tax = await sdk.createOrganization({
      ...admin,
      email: 'otro@atempo.test',
      identificationDocument: '11111111C',
    })
    const document = await sdk.createOrganization({
      ...admin,
      name: 'Otra',
      taxId: 'A12345678',
      email: 'otro@atempo.test',
    })
    const email = await sdk.createOrganization({
      ...admin,
      name: 'Otra',
      taxId: 'A12345678',
      identificationDocument: '11111111C',
    })

    expect(tax.ok).toBe(false)
    expect(document.ok).toBe(false)
    expect(email.ok).toBe(false)
    if (tax.ok || document.ok || email.ok) return
    expect(tax.error).toBeInstanceOf(AppError)
    expect(tax.error.code).toBe('CONFLICT')
    expect(document.error.code).toBe('CONFLICT')
    expect(email.error.code).toBe('CONFLICT')
    expect(sdk.persons.size()).toBe(1)
  })

  it('invites a teacher or student as pending and rejects another admin', async () => {
    const sdk = createSdk()
    const created = await sdk.createOrganization(admin)
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const organizationId = created.value.organization.id

    const invited = await sdk.invitePerson({ organizationId, ...teacher })
    const student = await sdk.invitePerson({
      organizationId,
      firstName: 'Ada',
      lastName: 'López',
      identificationDocument: '11223344C',
      email: 'ada.lopez@clase.test',
      birthDate: '',
      phone: '',
      role: 'student',
    })
    const adminInvite = await sdk.invitePerson({
      organizationId,
      ...teacher,
      email: 'otro@neoland.example',
      identificationDocument: '99887766D',
      role: 'organization_admin',
    })

    expect(invited.ok).toBe(true)
    expect(student.ok).toBe(true)
    expect(adminInvite.ok).toBe(false)
    if (!invited.ok || !student.ok || adminInvite.ok) return
    expect(invited.value.roles).toEqual(['teacher'])
    expect(invited.value.invitationStatus).toBe('pending')
    expect(student.value.roles).toEqual(['student'])
    expect(student.value.birthDate).toBeNull()
    expect(student.value.phone).toBeNull()
    expect(adminInvite.error.code).toBe('VALIDATION')
    const listed = await sdk.listPeople({ organizationId })
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.value).toHaveLength(3)
  })

  it('does not drop teacher or delete when AssignedCourseCount is N', async () => {
    const sdk = createSdk({
      assignedCourseCount: fixedAssignedCourseCount(2),
    })
    const created = await sdk.createOrganization(admin)
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const invited = await sdk.invitePerson({
      organizationId: created.value.organization.id,
      ...teacher,
    })
    expect(invited.ok).toBe(true)
    if (!invited.ok) return

    const patched = await sdk.patchPerson({
      personId: invited.value.id,
      roles: [],
    })
    const deleted = await sdk.deletePerson({ personId: invited.value.id })

    expect(patched.ok).toBe(false)
    expect(deleted.ok).toBe(false)
    if (patched.ok || deleted.ok) return
    expect(patched.error.code).toBe('VALIDATION')
    expect(deleted.error.code).toBe('VALIDATION')
    expect(await sdk.persons.findById(invited.value.id)).toEqual(invited.value)
  })

  it('lets the admin also be a teacher and rejects that on a student', async () => {
    const sdk = createSdk()
    const created = await sdk.createOrganization(admin)
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const student = await sdk.invitePerson({
      organizationId: created.value.organization.id,
      firstName: 'Ada',
      lastName: 'López',
      identificationDocument: '11223344C',
      email: 'ada.lopez@clase.test',
      role: 'student',
    })
    expect(student.ok).toBe(true)
    if (!student.ok) return

    const asTeacher = await sdk.patchPerson({
      personId: created.value.person.id,
      roles: ['organization_admin', 'teacher'],
    })
    const studentTeacher = await sdk.patchPerson({
      personId: student.value.id,
      roles: ['student', 'teacher'],
    })

    expect(asTeacher.ok).toBe(true)
    expect(studentTeacher.ok).toBe(false)
    if (!asTeacher.ok || studentTeacher.ok) return
    expect(asTeacher.value.roles).toEqual(['organization_admin', 'teacher'])
    expect(studentTeacher.error.code).toBe('VALIDATION')
  })

  it('keeps the admin email through concurrent directory updates', async () => {
    const sdk = createSdk()
    const created = await sdk.createOrganization(admin)
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const person = created.value.person

    const [changedAddress, editedName] = await Promise.all([
      sdk.patchPerson({
        personId: person.id,
        email: 'otro@neoland.example',
        lastName: 'Otro apellido',
      }),
      sdk.patchPerson({
        personId: person.id,
        email: '  PROFESOR@ATEMPO.TEST ',
        firstName: 'Álvaro',
      }),
    ])

    expect(changedAddress).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    })
    expect(editedName).toEqual({
      ok: true,
      value: { ...person, firstName: 'Álvaro' },
    })
    expect(await sdk.persons.findByEmail(person.email)).toMatchObject({
      id: person.id,
      firstName: 'Álvaro',
      lastName: person.lastName,
    })
    expect(await sdk.persons.findByEmail('otro@neoland.example')).toBeNull()
  })

  it('updates and reindexes the email for a teacher', async () => {
    const sdk = createSdk()
    const created = await sdk.createOrganization(admin)
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const invited = await sdk.invitePerson({
      organizationId: created.value.organization.id,
      ...teacher,
    })
    expect(invited.ok).toBe(true)
    if (!invited.ok) return

    const updated = await sdk.patchPerson({
      personId: invited.value.id,
      email: '  DOCENTE@Neoland.Example ',
    })

    expect(updated).toEqual({
      ok: true,
      value: { ...invited.value, email: 'docente@neoland.example' },
    })
    expect(await sdk.persons.findByEmail(invited.value.email)).toBeNull()
    expect(
      await sdk.persons.findByEmail('docente@neoland.example'),
    ).toMatchObject({ id: invited.value.id })
  })

  it('rejects identifier outside 5-20 letters or digits without writing', async () => {
    const sdk = createSdk()
    const result = await sdk.createOrganization({
      ...admin,
      taxId: 'AB',
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('VALIDATION')
    expect(sdk.persons.size()).toBe(0)
  })
})
