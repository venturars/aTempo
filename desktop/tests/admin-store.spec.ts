import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'
import {
  useAdminStore,
  previewRecurringSessions,
  setAdminApi,
  type RecurringSessionInput,
  type ClassSession,
  type CreateCourseInput,
  type CreateSessionInput,
  type InvitePersonInput,
  type MutationResult
} from '../../web/src/admin/adminStore'
import {
  adminResponse,
  connectionFailure,
  createPlanningApi,
  httpAdminApi,
  type AdminRequest,
  type AdminSessionPerson,
  type ApiCourse,
  type ApiPerson,
  type ApiResult,
  type ApiSession
} from '../../web/src/admin/adminApi'
import { configureApiBaseUrl } from '../../web/src/shared/apiUrl'
import { demoAdminApi } from '../src/renderer/src/admin/demoAdminApi'
import { FakeAdminServer, fakeAdminApi, localSeed } from './adminApiFake'

const validCourse: CreateCourseInput = {
  name: 'Nuevo curso',
  teacherId: 'person-teacher',
  studentIds: ['person-student-ana']
}
const validCourseEdit = { ...validCourse, version: 1 }
const validSession: CreateSessionInput = {
  courseId: 'course-web',
  date: '2026-11-20',
  startsAt: '09:00',
  endsAt: '11:00',
  room: 'Aula 4'
}

let documentNumber = 0

// Los tests hablan de «nombre completo»: la primera palabra es el nombre y el resto, los apellidos.
// Cada llamada usa un documento nuevo para que solo choque cuando el test lo busca.
function personInput(input: {
  name: string
  email: string
  role: string
  identificationDocument?: string
}): InvitePersonInput {
  documentNumber += 1
  const [firstName = '', ...lastNames] = input.name.trim().split(/\s+/)
  return {
    firstName,
    lastName: lastNames.join(' ') || 'Prueba',
    identificationDocument:
      input.identificationDocument ?? `X${String(documentNumber).padStart(7, '0')}`,
    email: input.email,
    birthDate: '',
    phone: '',
    role: input.role as InvitePersonInput['role']
  }
}

async function valueOf<T>(pending: MutationResult<T> | Promise<MutationResult<T>>): Promise<T> {
  const result = await pending
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error(result.error)
  return result.value
}

async function expectRejectedWithoutWrite(
  run: () => MutationResult<unknown> | Promise<MutationResult<unknown>>
): Promise<void> {
  const before = useAdminStore.getState()
  const requestCount = api.requests.length
  const result = await run()
  expect(result.ok).toBe(false)
  if (!result.ok) expect(result.error.length).toBeGreaterThan(0)
  expect(useAdminStore.getState()).toBe(before)
  expect(api.requests).toHaveLength(requestCount)
}

let api: FakeAdminServer

function adminData(): Record<string, unknown> {
  const { organization, people, courses, sessions, currentPersonId } = useAdminStore.getState()
  return { organization, people, courses, sessions, currentPersonId }
}

async function openAdmin(): Promise<void> {
  api = new FakeAdminServer()
  setAdminApi(fakeAdminApi(api))
  useAdminStore.getState().clear()
  await useAdminStore.getState().load()
  useAdminStore.setState(localSeed())
}

test.beforeEach(openAdmin)

test('admin requests keep their API base and session credentials', async () => {
  const originalFetch = globalThis.fetch
  const requests: { url: string; credentials: RequestCredentials | undefined }[] = []
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), credentials: init?.credentials })
    return new Response('{}', { status: 200 })
  }

  try {
    configureApiBaseUrl()
    await httpAdminApi.getOrganization('org-one')
    configureApiBaseUrl('https://api.example.test/custom///')
    await httpAdminApi.getOrganization('org-two')

    expect(requests).toEqual([
      { url: '/api/organizations/org-one', credentials: 'include' },
      { url: 'https://api.example.test/custom/organizations/org-two', credentials: 'include' }
    ])
  } finally {
    configureApiBaseUrl()
    globalThis.fetch = originalFetch
  }
})

const planningCourse = '/organizations/org-neoland/courses/course-web'
const planningSessions = `${planningCourse}/sessions`

function installPlanningApi(request: AdminRequest): void {
  const loaded = useAdminStore.getState()
  setAdminApi({ ...fakeAdminApi(api), planning: createPlanningApi(request) })
  useAdminStore.setState(loaded)
}

test('the Electron demo adapter supports course and session changes in the store', async () => {
  setAdminApi(demoAdminApi)
  useAdminStore.getState().clear()
  await useAdminStore.getState().load()
  expect(useAdminStore.getState()).toMatchObject({
    loadState: 'ready',
    currentPersonId: 'person-admin',
    courses: [],
    sessions: []
  })

  const course = await valueOf(useAdminStore.getState().createCourse(validCourse))
  expect(course.version).toBe(1)
  const session = await valueOf(
    useAdminStore.getState().createSession({ ...validSession, courseId: course.id })
  )
  await valueOf(
    useAdminStore.getState().updateCourse(course.id, {
      ...validCourse,
      name: 'Curso de escritorio actualizado',
      version: course.version
    })
  )
  expect(useAdminStore.getState().courses).toEqual([
    { ...course, name: 'Curso de escritorio actualizado', version: 2 }
  ])
  expect(useAdminStore.getState().sessions).toEqual([session])
  await valueOf(useAdminStore.getState().deleteCourse(course.id))
  expect(useAdminStore.getState()).toMatchObject({ courses: [], sessions: [] })
  const invited = await valueOf(
    useAdminStore
      .getState()
      .invitePerson(personInput({ name: 'Dana Demo', email: 'dana@clase.test', role: 'student' }))
  )
  expect(invited.state).toBe('invited')
  expect(invited.invitationDeliveryStatus).toBeUndefined()
  expect((await useAdminStore.getState().retryPersonInvitation(invited.id)).ok).toBe(false)
})

test('a concurrent invitation retry sends once and its late response leaves the reopened directory unchanged', async () => {
  api.invitationDeliveryStatus = 'failed'
  const requests: { organizationId: string; personId: string }[] = []
  const inFlight = Promise.withResolvers<ApiResult<ApiPerson>>()
  setAdminApi({
    ...fakeAdminApi(api),
    retryPersonInvitation: (organizationId, personId) => {
      requests.push({ organizationId, personId })
      return inFlight.promise
    }
  })
  await useAdminStore.getState().load()
  const invited = await valueOf(
    useAdminStore
      .getState()
      .invitePerson(personInput({ name: 'Nora Nueva', email: 'nora@clase.test', role: 'teacher' }))
  )
  const firstRetry = useAdminStore.getState().retryPersonInvitation(invited.id)
  expect((await useAdminStore.getState().retryPersonInvitation(invited.id)).ok).toBe(false)
  expect(requests).toEqual([{ organizationId: invited.organizationId, personId: invited.id }])

  useAdminStore.getState().clear()
  await useAdminStore.getState().load()
  const reopened = useAdminStore.getState().people
  const persisted = api.people.find(({ id }) => id === invited.id)!
  inFlight.resolve({ ok: true, value: { ...persisted, invitation_delivery_status: 'sent' } })

  expect((await firstRetry).ok).toBe(false)
  expect(useAdminStore.getState().people).toEqual(reopened)
  expect(reopened.find(({ id }) => id === invited.id)?.invitationDeliveryStatus).toBe('failed')
})

test('invites people, assigns pending people and creates a coherent scheduled session', async () => {
  const teacher = await valueOf(
    useAdminStore.getState().invitePerson(
      personInput({
        name: '  Elena Docente  ',
        email: ' ELENA@CLASE.TEST ',
        role: 'teacher'
      })
    )
  )
  const student = await valueOf(
    useAdminStore.getState().invitePerson(
      personInput({
        name: 'Bruno Alumno',
        email: 'bruno@clase.test',
        role: 'student'
      })
    )
  )
  expect(teacher).toMatchObject({
    name: 'Elena Docente',
    email: 'elena@clase.test',
    state: 'invited',
    roles: ['teacher']
  })
  expect(student).toMatchObject({ state: 'invited', roles: ['student'] })
  const course = await valueOf(
    useAdminStore.getState().createCourse({
      name: '  Curso nuevo  ',
      teacherId: teacher.id,
      studentIds: [student.id]
    })
  )
  const session = await valueOf(
    useAdminStore.getState().createSession({ ...validSession, courseId: course.id })
  )
  expect(course).toMatchObject({
    name: 'Curso nuevo',
    teacherId: teacher.id,
    studentIds: [student.id]
  })
  expect(session).toMatchObject({
    courseId: course.id,
    organizationId: course.organizationId,
    state: 'scheduled'
  })
  expect(useAdminStore.getState().people.find((person) => person.id === teacher.id)?.state).toBe(
    'invited'
  )
  expect(useAdminStore.getState().people.find((person) => person.id === student.id)?.state).toBe(
    'invited'
  )
  expect(JSON.stringify(useAdminStore.getState())).not.toContain('password')
})

test('the admin is also an eligible teacher and IDs remain independent of names', async () => {
  const admin = useAdminStore.getState().people.find((person) => person.id === 'person-admin')!
  expect(admin.roles).toEqual(['admin', 'teacher'])
  const first = await valueOf(
    useAdminStore.getState().createCourse({ ...validCourse, teacherId: admin.id })
  )
  const second = await valueOf(
    useAdminStore.getState().createCourse({ ...validCourse, teacherId: admin.id })
  )
  expect(first.id).not.toBe(second.id)
  expect(first.teacherId).toBe(admin.id)
  const students = ['person-student-ana']
  const copied = await valueOf(
    useAdminStore.getState().createCourse({ ...validCourse, studentIds: students })
  )
  students.push('person-student-luis')
  expect(copied.studentIds).toEqual(['person-student-ana'])
})

for (const input of [
  { name: ' ', email: 'a@clase.test', role: 'student' },
  { name: 'Ana', email: 'not-an-email', role: 'student' },
  { name: 'Ana', email: ' ANA@NEOLAND.EXAMPLE ', role: 'student' },
  { name: 'Otro admin', email: 'otro@clase.test', role: 'admin' }
]) {
  test(`rejects invalid invitation ${JSON.stringify(input)} without writes`, async () => {
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().invitePerson(personInput(input))
    )
  })
}

for (const input of [
  { ...validCourse, name: ' ' },
  { ...validCourse, teacherId: 'missing' },
  { ...validCourse, teacherId: 'person-student-ana' },
  { ...validCourse, studentIds: ['missing'] },
  { ...validCourse, studentIds: ['person-teacher'] },
  { ...validCourse, studentIds: ['person-student-ana', 'person-student-ana'] }
]) {
  test(`rejects invalid course ${JSON.stringify(input)} without writes`, async () => {
    await expectRejectedWithoutWrite(() => useAdminStore.getState().createCourse(input))
  })
}

for (const patch of [
  { courseId: 'missing' },
  { date: '2026-02-29' },
  { date: '2026-04-31' },
  { date: '2026-13-01' },
  { date: '0000-01-01' },
  { date: '2026-1-01' },
  { startsAt: '24:00' },
  { endsAt: '09:60' },
  { startsAt: '9:00' },
  { endsAt: '09:00' },
  { endsAt: '08:59' },
  { room: ' ' }
]) {
  test(`rejects invalid session ${JSON.stringify(patch)} without writes`, async () => {
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().createSession({ ...validSession, ...patch })
    )
  })
}

test('accepts an actual leap day', async () => {
  const session = await valueOf(
    useAdminStore.getState().createSession({ ...validSession, date: '2028-02-29' })
  )
  expect(session.date).toBe('2028-02-29')
})

for (const currentPersonId of [null, 'missing', 'person-student-ana', 'person-teacher']) {
  test(`guards all management actions for identity ${currentPersonId}`, async () => {
    useAdminStore.setState({ currentPersonId })
    await expectRejectedWithoutWrite(() =>
      useAdminStore
        .getState()
        .invitePerson(
          personInput({ name: 'Persona', email: 'persona@clase.test', role: 'student' })
        )
    )
    await expectRejectedWithoutWrite(() => useAdminStore.getState().createCourse(validCourse))
    await expectRejectedWithoutWrite(() => useAdminStore.getState().createSession(validSession))
  })
}

test('rejects people, courses and admin identities from another organisation', async () => {
  const state = useAdminStore.getState()
  const foreignTeacher = {
    ...state.people.find((person) => person.id === 'person-teacher')!,
    id: 'foreign-teacher',
    organizationId: 'other'
  }
  const foreignStudent = {
    ...state.people.find((person) => person.id === 'person-student-ana')!,
    id: 'foreign-student',
    organizationId: 'other'
  }
  const foreignCourse = { ...state.courses[0], id: 'foreign-course', organizationId: 'other' }
  useAdminStore.setState({
    people: [...state.people, foreignTeacher, foreignStudent],
    courses: [...state.courses, foreignCourse]
  })
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().createCourse({ ...validCourse, teacherId: foreignTeacher.id })
  )
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().createCourse({ ...validCourse, studentIds: [foreignStudent.id] })
  )
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().createSession({ ...validSession, courseId: foreignCourse.id })
  )
  useAdminStore.setState({
    people: useAdminStore
      .getState()
      .people.map((person) =>
        person.id === 'person-admin' ? { ...person, organizationId: 'other' } : person
      )
  })
  await expectRejectedWithoutWrite(() => useAdminStore.getState().createCourse(validCourse))
})

test('clear empties the store and load reads the saved people again', async () => {
  await valueOf(
    useAdminStore
      .getState()
      .invitePerson(personInput({ name: 'Nueva', email: 'nueva@clase.test', role: 'student' }))
  )
  useAdminStore.getState().clear()
  expect(useAdminStore.getState()).toMatchObject({
    loadState: 'idle',
    currentPersonId: null,
    people: [],
    courses: [],
    sessions: []
  })
  await useAdminStore.getState().load()
  expect(useAdminStore.getState().loadState).toBe('ready')
  expect(useAdminStore.getState().currentPersonId).toBe('person-admin')
  expect(useAdminStore.getState().people).toHaveLength(5)
  expect(useAdminStore.getState().courses).toEqual([])
})

test('maps API people to the web model', async () => {
  const ana = useAdminStore.getState().people.find((person) => person.id === 'person-student-ana')
  expect(ana).toEqual({
    id: 'person-student-ana',
    organizationId: 'org-neoland',
    name: 'Ana López',
    firstName: 'Ana',
    lastName: 'López',
    identificationDocument: '34567890V',
    email: 'ana@neoland.example',
    birthDate: '2001-02-15',
    phone: '',
    roles: ['student'],
    state: 'active'
  })
  const admin = useAdminStore.getState().people.find((person) => person.id === 'person-admin')
  expect(admin?.roles).toEqual(['admin', 'teacher'])
})

test('a session without an organization admin loads nothing', async () => {
  setAdminApi(fakeAdminApi(api, 'nadie@atempo.test'))
  useAdminStore.getState().clear()
  await useAdminStore.getState().load()
  expect(useAdminStore.getState()).toMatchObject({ loadState: 'without-organization', people: [] })
  setAdminApi(fakeAdminApi(api, 'lucia@neoland.example'))
  useAdminStore.getState().clear()
  await useAdminStore.getState().load()
  expect(useAdminStore.getState().loadState).toBe('without-organization')
})

test('an unavailable API leaves the store empty and a 401 signs out', async () => {
  api.nextFailure = { status: 503, message: 'POSTGRES_API_UNAVAILABLE' }
  useAdminStore.getState().clear()
  await useAdminStore.getState().load()
  expect(useAdminStore.getState()).toMatchObject({ loadState: 'unavailable', people: [] })
  await useAdminStore.getState().load()
  expect(useAdminStore.getState().loadState).toBe('ready')
  api.nextFailure = { status: 401, message: 'La sesión no es válida o ha caducado.' }
  const result = await useAdminStore
    .getState()
    .invitePerson(personInput({ name: 'Nueva', email: 'nueva@clase.test', role: 'student' }))
  expect(result.ok).toBe(false)
  expect(useAdminStore.getState()).toMatchObject({ loadState: 'signed-out', people: [] })
})

test('load runs once at a time and a load finished after clear changes nothing', async () => {
  useAdminStore.getState().clear()
  const first = useAdminStore.getState().load()
  const second = useAdminStore.getState().load()
  useAdminStore.getState().clear()
  await Promise.all([first, second])
  expect(api.requests.filter((request) => request.method === 'GET')).toHaveLength(2)
  expect(useAdminStore.getState()).toMatchObject({ loadState: 'idle', people: [] })
})

test('a save finished after clear does not write into the closed administration', async () => {
  const pending = useAdminStore
    .getState()
    .invitePerson(personInput({ name: 'Tarde', email: 'tarde@clase.test', role: 'student' }))
  useAdminStore.getState().clear()
  const result = await pending
  expect(result.ok).toBe(false)
  expect(useAdminStore.getState().people).toEqual([])
})

for (const loss of ['role', 'organization'] as const) {
  test(`403 invalidates a pending directory read after a change of ${loss}`, async () => {
    const loaded = useAdminStore.getState()
    const activePerson = api.sessionPerson('profesor@atempo.test')!
    const identity = Promise.withResolvers<ApiResult<AdminSessionPerson | null>>()
    const oldCourses = Promise.withResolvers<ApiResult<ApiCourse[]>>()
    const readStarted = Promise.withResolvers<void>()
    let identityReads = 0
    setAdminApi({
      ...fakeAdminApi(api),
      readSessionPerson: () => {
        identityReads += 1
        return identity.promise
      },
      patchPerson: async () => ({
        ok: false,
        status: 403,
        error: 'errors.connection',
        unauthenticated: false
      }),
      planning: {
        ...createPlanningApi(async () => ({
          ok: false,
          error: 'errors.connection',
          unauthenticated: false
        })),
        listCourses: () => {
          readStarted.resolve()
          return oldCourses.promise
        }
      }
    })
    useAdminStore.setState(loaded)
    const oldRead = useAdminStore.getState().deletePerson('person-student-luis')
    await readStarted.promise
    const person = useAdminStore.getState().people.find(({ id }) => id === 'person-student-ana')!
    const denied = await useAdminStore
      .getState()
      .updatePerson(person.id, { ...person, role: 'student' })
    expect(denied.ok).toBe(false)
    expect(identityReads).toBe(1)
    expect(useAdminStore.getState()).toMatchObject({
      loadState: 'checking-access',
      currentPersonId: null
    })
    const requestsAfterDenial = api.requests.length
    await expect(useAdminStore.getState().deletePerson(person.id)).resolves.toMatchObject({
      ok: false
    })
    expect(api.requests).toHaveLength(requestsAfterDenial)

    identity.resolve({
      ok: true,
      value:
        loss === 'role'
          ? { ...activePerson, roles: ['teacher'] }
          : { ...activePerson, organization_id: 'org-other' }
    })
    await expect.poll(() => useAdminStore.getState().loadState).toBe('permission-lost')
    const cleared = useAdminStore.getState()
    expect(cleared).toMatchObject({
      organization: { id: '' },
      currentPersonId: null,
      people: [],
      courses: [],
      sessions: []
    })
    oldCourses.resolve({ ok: true, value: api.courses })
    await expect(oldRead).resolves.toMatchObject({ ok: false })
    expect(useAdminStore.getState()).toBe(cleared)
  })
}

test('a student cannot become a teacher, as in the SDK', async () => {
  const ana = useAdminStore.getState().people.find((person) => person.id === 'person-student-ana')!
  useAdminStore.setState({
    courses: useAdminStore.getState().courses.map((course) => ({ ...course, studentIds: [] }))
  })
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().updatePerson(ana.id, { ...ana, role: 'teacher' })
  )
})

test('the admin cannot change the email they log in with', async () => {
  const admin = useAdminStore.getState().people.find((person) => person.id === 'person-admin')!
  await expectRejectedWithoutWrite(() =>
    useAdminStore
      .getState()
      .updateAdmin({ ...admin, email: 'ventura@neoland.example', teaches: true })
  )
})

test('an API rejection keeps the store unchanged', async () => {
  const before = useAdminStore.getState()
  api.nextFailure = { status: 409, message: 'Ya existe una persona con ese documento.' }
  const result = await useAdminStore
    .getState()
    .invitePerson(personInput({ name: 'Nueva', email: 'nueva@clase.test', role: 'student' }))
  expect(result).toEqual({ ok: false, error: 'Ya existe una persona con ese documento.' })
  expect(useAdminStore.getState()).toBe(before)
})

test('edits people in place with every person field normalized', async () => {
  const invited = await valueOf(
    useAdminStore
      .getState()
      .invitePerson(personInput({ name: 'Nueva', email: 'nueva@clase.test', role: 'teacher' }))
  )
  const edited = await valueOf(
    useAdminStore.getState().updatePerson(invited.id, {
      firstName: '  Nombre  ',
      lastName: ' Corregido Ruiz ',
      identificationDocument: ' 12.345.678-z ',
      email: ' NUEVA@CLASE.TEST ',
      birthDate: '2000-05-01',
      phone: ' +34 600 000 000 ',
      role: 'teacher'
    })
  )
  expect(edited).toEqual({
    ...invited,
    name: 'Nombre Corregido Ruiz',
    firstName: 'Nombre',
    lastName: 'Corregido Ruiz',
    identificationDocument: '12345678Z',
    email: 'nueva@clase.test',
    birthDate: '2000-05-01',
    phone: '+34 600 000 000',
    roles: ['teacher']
  })
  expect(useAdminStore.getState().people).toHaveLength(5)
})

test('there is a single admin: nobody else can become admin and the admin edits only their own account', async () => {
  const teacher = await valueOf(
    useAdminStore
      .getState()
      .updatePerson(
        'person-teacher',
        personInput({ name: 'Lucía García', email: 'lucia@neoland.example', role: 'teacher' })
      )
  )
  expect(teacher.roles).toEqual(['teacher'])
  await expectRejectedWithoutWrite(() =>
    useAdminStore
      .getState()
      .updatePerson(
        'person-admin',
        personInput({ name: 'Ventura Rodríguez', email: 'profesor@atempo.test', role: 'teacher' })
      )
  )
  expect(
    useAdminStore.getState().people.filter((person) => person.roles.includes('admin'))
  ).toHaveLength(1)
  await expectRejectedWithoutWrite(() => useAdminStore.getState().deletePerson('person-admin'))
})

test('the admin decides whether they also teach, but keeps teaching while they have courses', async () => {
  const admin = useAdminStore.getState().people.find((person) => person.id === 'person-admin')!
  const ownData = {
    firstName: admin.firstName,
    lastName: admin.lastName,
    identificationDocument: admin.identificationDocument,
    email: admin.email,
    birthDate: admin.birthDate,
    phone: admin.phone
  }
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().updateAdmin({ ...ownData, teaches: false })
  )
  const course = useAdminStore.getState().courses.find((item) => item.id === 'course-web')!
  await valueOf(
    useAdminStore.getState().updateCourse(course.id, {
      name: course.name,
      teacherId: 'person-teacher',
      studentIds: course.studentIds,
      version: course.version
    })
  )
  const onlyAdmin = await valueOf(
    useAdminStore.getState().updateAdmin({ ...ownData, teaches: false })
  )
  expect(onlyAdmin).toMatchObject({ id: 'person-admin', roles: ['admin'], state: 'active' })
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().createCourse({ ...validCourse, teacherId: 'person-admin' })
  )
  const teaching = await valueOf(
    useAdminStore.getState().updateAdmin({ ...ownData, firstName: ' Ventura José ', teaches: true })
  )
  expect(teaching).toMatchObject({ name: 'Ventura José Rodríguez', roles: ['admin', 'teacher'] })
  await valueOf(
    useAdminStore.getState().createCourse({ ...validCourse, teacherId: 'person-admin' })
  )
  expect(useAdminStore.getState().currentPersonId).toBe('person-admin')
})

for (const [field, value] of [
  ['firstName', ' '],
  ['lastName', ''],
  ['identificationDocument', '12/34'],
  ['identificationDocument', ' 50.123.456-k '],
  ['email', 'ana@'],
  ['birthDate', '2999-01-01'],
  ['birthDate', '2001-02-30'],
  ['phone', '600-111'],
  ['phone', '12345']
] as const) {
  test(`rejects an invitation with ${field} ${JSON.stringify(value)} without writes`, async () => {
    const input = personInput({ name: 'Persona Nueva', email: 'nueva@clase.test', role: 'student' })
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().invitePerson({ ...input, [field]: value })
    )
  })
}

test('accepts an invitation without birth date or phone', async () => {
  const person = await valueOf(
    useAdminStore
      .getState()
      .invitePerson(
        personInput({ name: 'Sin Opcionales', email: 'sin@clase.test', role: 'student' })
      )
  )
  expect(person).toMatchObject({ birthDate: '', phone: '', state: 'invited' })
})

test('rejects duplicate emails and documents and role changes that would break existing assignments', async () => {
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().updatePerson(
      'person-student-ana',
      personInput({
        name: 'Ana López',
        email: 'ana@neoland.example',
        role: 'student',
        identificationDocument: '45678901-g'
      })
    )
  )
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().updatePerson(
      'person-student-ana',
      personInput({
        name: 'Ana',
        email: ' LUIS@NEOLAND.EXAMPLE ',
        role: 'student'
      })
    )
  )
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().updatePerson(
      'person-student-ana',
      personInput({
        name: 'Ana',
        email: 'ana@neoland.example',
        role: 'teacher'
      })
    )
  )
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().updatePerson(
      'person-teacher',
      personInput({
        name: 'Lucía',
        email: 'lucia@neoland.example',
        role: 'student'
      })
    )
  )
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().updatePerson(
      'person-student-ana',
      personInput({
        name: '',
        email: 'ana@neoland.example',
        role: 'student'
      })
    )
  )
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().updatePerson(
      'person-student-ana',
      personInput({
        name: 'Ana',
        email: 'invalid',
        role: 'student'
      })
    )
  )
})

test('deleting a student removes all own enrolments atomically and leaves sessions intact', async () => {
  const before = useAdminStore.getState()
  const foreignCourse = {
    ...before.courses[0],
    id: 'foreign',
    organizationId: 'elsewhere',
    studentIds: ['foreign-student']
  }
  useAdminStore.setState({ courses: [...before.courses, foreignCourse] })
  let writes = 0
  const unsubscribe = useAdminStore.subscribe(() => writes++)
  try {
    await valueOf(useAdminStore.getState().deletePerson('person-student-ana'))
    expect(writes).toBe(1)
    const after = useAdminStore.getState()
    expect(after.people.some((person) => person.id === 'person-student-ana')).toBe(false)
    expect(
      after.courses
        .filter((course) => course.organizationId === after.organization.id)
        .every((course) => !course.studentIds.includes('person-student-ana'))
    ).toBe(true)
    expect(after.courses.find((course) => course.id === foreignCourse.id)).toBe(foreignCourse)
    expect(after.sessions).toBe(before.sessions)
  } finally {
    unsubscribe()
  }
})

test('an assigned teacher can only be deleted after reassignment', async () => {
  await expectRejectedWithoutWrite(() => useAdminStore.getState().deletePerson('person-teacher'))
  const course = useAdminStore.getState().courses.find((item) => item.id === 'course-design')!
  await valueOf(
    useAdminStore.getState().updateCourse(course.id, {
      name: course.name,
      teacherId: 'person-admin',
      studentIds: course.studentIds,
      version: course.version
    })
  )
  await valueOf(useAdminStore.getState().deletePerson('person-teacher'))
  expect(useAdminStore.getState().people.some((person) => person.id === 'person-teacher')).toBe(
    false
  )
  expect(useAdminStore.getState().courses.find((item) => item.id === course.id)?.teacherId).toBe(
    'person-admin'
  )
})

test('course edits preserve IDs and sessions while changing the teacher and roster', async () => {
  const before = useAdminStore.getState()
  const edited = await valueOf(
    useAdminStore.getState().updateCourse('course-web', {
      name: '  Curso actualizado ',
      teacherId: 'person-teacher',
      studentIds: ['person-student-luis'],
      version: before.courses[0].version
    })
  )
  expect(edited).toEqual({
    ...before.courses[0],
    name: 'Curso actualizado',
    teacherId: 'person-teacher',
    studentIds: ['person-student-luis'],
    version: before.courses[0].version + 1
  })
  expect(useAdminStore.getState().sessions).toBe(before.sessions)
  for (const input of [
    { ...validCourse, name: '' },
    { ...validCourse, teacherId: 'person-student-ana' },
    { ...validCourse, studentIds: ['person-teacher'] },
    { ...validCourse, studentIds: ['person-student-ana', 'person-student-ana'] }
  ])
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().updateCourse('course-web', { ...input, version: edited.version })
    )
})

test('deleting a course atomically removes only its own sessions and no people', async () => {
  const before = useAdminStore.getState()
  const foreignSession = {
    ...before.sessions[0],
    id: 'foreign-session',
    organizationId: 'elsewhere',
    courseId: 'foreign-course'
  }
  useAdminStore.setState({ sessions: [...before.sessions, foreignSession] })
  let writes = 0
  const unsubscribe = useAdminStore.subscribe(() => writes++)
  try {
    await valueOf(useAdminStore.getState().deleteCourse('course-web'))
    expect(writes).toBe(1)
    const after = useAdminStore.getState()
    expect(after.courses.map((course) => course.id)).toEqual(['course-design'])
    expect(after.sessions.map((session) => session.id)).toEqual([
      'session-design',
      'foreign-session'
    ])
    expect(after.people).toBe(before.people)
  } finally {
    unsubscribe()
  }
})

for (const resource of ['course', 'session'] as const) {
  for (const committed of [true, false]) {
    test(`reconciles an uncertain ${resource} deletion when the resource ${committed ? 'is missing' : 'still exists'}`, async () => {
      const deletePath =
        resource === 'course'
          ? `${planningCourse}?view=planning`
          : `${planningSessions}/session-web`
      const readPath = resource === 'course' ? deletePath : planningSessions
      let firstDelete = true
      let firstRead = true
      installPlanningApi(async <T>(...args: Parameters<AdminRequest>) => {
        const [path, method, body] = args
        if (method === 'DELETE' && firstDelete) {
          firstDelete = false
          if (!committed) api.nextFailure = { status: 504, message: 'Servicio no disponible' }
          api.handle(method, path, body)
          return connectionFailure
        }
        if (method === 'GET' && firstRead) {
          firstRead = false
          api.nextFailure = { status: 503, message: 'Servicio no disponible' }
        }
        const response = api.handle(method, path, body)
        return adminResponse<T>(response.status, response.json ?? null)
      })
      const state = useAdminStore.getState()
      const remove = (): Promise<MutationResult<null>> =>
        resource === 'course'
          ? state.deleteCourse('course-web')
          : state.deleteSession('session-web')
      const requestsBefore = api.requests.length

      for (let attempt = 0; attempt < 2; attempt += 1) {
        expect(await remove()).toEqual({ ok: false, error: 'errors.deletionPending' })
        expect(useAdminStore.getState().courses).toBe(state.courses)
        expect(useAdminStore.getState().sessions).toBe(state.sessions)
      }
      if (committed) {
        await valueOf(remove())
      } else {
        expect(await remove()).toEqual({ ok: false, error: 'errors.deletionUnconfirmed' })
        expect(useAdminStore.getState().courses).toBe(state.courses)
        expect(useAdminStore.getState().sessions).toBe(state.sessions)
        await valueOf(remove())
      }

      const { courses, people, sessions } = useAdminStore.getState()
      expect(courses.map(({ id }) => id)).toEqual(
        resource === 'course' ? ['course-design'] : ['course-web', 'course-design']
      )
      expect(sessions.map(({ id }) => id)).toEqual(['session-design'])
      expect(people).toBe(state.people)
      expect(api.requests.slice(requestsBefore).map(({ method, path }) => [method, path])).toEqual([
        ['DELETE', deletePath],
        ['GET', readPath],
        ['GET', readPath],
        ...(committed ? [] : [['DELETE', deletePath]])
      ])
    })
  }
}

test('session edits keep their course and deleting one leaves courses and other sessions intact', async () => {
  const before = useAdminStore.getState()
  const edited = await valueOf(
    useAdminStore.getState().updateSession('session-web', {
      ...validSession,
      version: before.sessions[0].version,
      date: '2026-12-01',
      startsAt: '12:00',
      endsAt: '13:30',
      room: ' Aula 8 '
    })
  )
  expect(edited).toEqual({
    ...before.sessions[0],
    date: '2026-12-01',
    startsAt: '12:00',
    endsAt: '13:30',
    room: 'Aula 8',
    version: 2
  })
  expect(
    await useAdminStore.getState().updateSession('session-web', {
      ...validSession,
      version: before.sessions[0].version
    })
  ).toEqual({ ok: false, error: 'errors.sessionVersionConflict' })
  expect(useAdminStore.getState().sessions[0]).toEqual(edited)
  for (const patch of [
    { courseId: 'course-design' },
    { date: '2026-02-29' },
    { startsAt: '24:00' },
    { endsAt: '09:00' },
    { room: '' }
  ]) {
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().updateSession('session-web', {
        ...validSession,
        version: edited.version,
        ...patch
      })
    )
  }
  await valueOf(useAdminStore.getState().deleteSession('session-web'))
  expect(useAdminStore.getState().sessions.map((session) => session.id)).toEqual(['session-design'])
  expect(useAdminStore.getState().courses).toBe(before.courses)
  expect(useAdminStore.getState().people).toBe(before.people)
})

test('a late edit keeps the newer confirmed session version', async () => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const current = api.sessions.find(({ id }) => id === 'session-web')!
  const loaded = useAdminStore.getState()
  setAdminApi({
    ...fakeAdminApi(api),
    planning: {
      ...httpAdminApi.planning,
      patchSession: async (_organization, _course, _id, fields) => {
        const saved = { ...current, ...fields, version: fields.version + 1 }
        if (fields.version === 1) {
          started.resolve()
          await release.promise
        }
        return { ok: true, value: saved }
      }
    }
  })
  const store = useAdminStore.getState()
  useAdminStore.setState(loaded)
  const first = store.updateSession(current.id, { ...validSession, version: 1, room: 'Primera' })
  try {
    await started.promise
    await valueOf(store.updateSession(current.id, { ...validSession, version: 2, room: 'Segunda' }))
    const row = (): ClassSession | undefined =>
      useAdminStore.getState().sessions.find(({ id }) => id === current.id)
    expect(row()).toMatchObject({ version: 3, room: 'Segunda' })
    release.resolve()
    await valueOf(first)
    expect(row()).toMatchObject({ version: 3, room: 'Segunda' })
  } finally {
    release.resolve()
  }
})

test('new IDs never reuse deleted people, courses or sessions in the same run', async () => {
  const temporal = personInput({ name: 'Temporal', email: 'temp@clase.test', role: 'student' })
  const person = await valueOf(useAdminStore.getState().invitePerson(temporal))
  await valueOf(useAdminStore.getState().deletePerson(person.id))
  expect((await valueOf(useAdminStore.getState().invitePerson(temporal))).id).not.toBe(person.id)
  const course = await valueOf(useAdminStore.getState().createCourse(validCourse))
  await valueOf(useAdminStore.getState().deleteCourse(course.id))
  expect((await valueOf(useAdminStore.getState().createCourse(validCourse))).id).not.toBe(course.id)
  const session = await valueOf(useAdminStore.getState().createSession(validSession))
  await valueOf(useAdminStore.getState().deleteSession(session.id))
  expect((await valueOf(useAdminStore.getState().createSession(validSession))).id).not.toBe(
    session.id
  )
})

for (const currentPersonId of [null, 'missing', 'person-student-ana', 'person-teacher']) {
  test(`guards all update and delete actions for ${currentPersonId}`, async () => {
    useAdminStore.setState({ currentPersonId })
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().updatePerson(
        'person-student-ana',
        personInput({
          name: 'Ana',
          email: 'ana@neoland.example',
          role: 'student'
        })
      )
    )
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().deletePerson('person-student-ana')
    )
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().updateCourse('course-web', validCourseEdit)
    )
    await expectRejectedWithoutWrite(() => useAdminStore.getState().deleteCourse('course-web'))
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().updateSession('session-web', { ...validSession, version: 1 })
    )
    await expectRejectedWithoutWrite(() => useAdminStore.getState().deleteSession('session-web'))
  })
}

test('unknown and foreign entity IDs cannot be updated or deleted', async () => {
  const state = useAdminStore.getState()
  useAdminStore.setState({
    people: [...state.people, { ...state.people[2], id: 'foreign', organizationId: 'elsewhere' }],
    courses: [
      ...state.courses,
      { ...state.courses[0], id: 'foreign', organizationId: 'elsewhere' }
    ],
    sessions: [
      ...state.sessions,
      { ...state.sessions[0], id: 'foreign', organizationId: 'elsewhere' }
    ]
  })
  for (const id of ['missing', 'foreign']) {
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().updatePerson(
        id,
        personInput({
          name: 'Persona',
          email: 'persona@clase.test',
          role: 'student'
        })
      )
    )
    await expectRejectedWithoutWrite(() => useAdminStore.getState().deletePerson(id))
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().updateCourse(id, validCourseEdit)
    )
    await expectRejectedWithoutWrite(() => useAdminStore.getState().deleteCourse(id))
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().updateSession(id, { ...validSession, version: 1 })
    )
    await expectRejectedWithoutWrite(() => useAdminStore.getState().deleteSession(id))
  }
})

test('rejects deletion without writes when malformed foreign records reference an owned entity', async () => {
  const state = useAdminStore.getState()
  useAdminStore.setState({
    courses: [
      ...state.courses,
      { ...state.courses[0], id: 'foreign-course', organizationId: 'elsewhere' }
    ],
    sessions: [
      ...state.sessions,
      { ...state.sessions[0], id: 'foreign-session', organizationId: 'elsewhere' }
    ]
  })
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().deletePerson('person-student-ana')
  )
  await expectRejectedWithoutWrite(() => useAdminStore.getState().deleteCourse('course-web'))
})

const weeklyInput: RecurringSessionInput = {
  courseId: 'course-web',
  startDate: '2026-11-02',
  endDate: '2026-11-11',
  weekdays: [1, 3],
  startsAt: '09:00',
  endsAt: '11:00',
  room: ' Aula semanal '
}
const weeklyDates = ['2026-11-02', '2026-11-04', '2026-11-09', '2026-11-11']

for (const mutation of ['creation', 'edit', 'session deletion', 'course deletion'] as const) {
  test(`a late post-batch list cannot undo a confirmed ${mutation}`, async () => {
    expect(
      api.handle('POST', planningSessions, {
        date: weeklyDates[0],
        starts_at: weeklyInput.startsAt,
        ends_at: weeklyInput.endsAt,
        room: 'Fecha ya programada'
      }).status
    ).toBe(201)
    const listingStarted = Promise.withResolvers<void>()
    const releaseListing = Promise.withResolvers<void>()
    let listReads = 0
    installPlanningApi(async <T>(...args: Parameters<AdminRequest>) => {
      const [path, method, body] = args
      const response = api.handle(method, path, body)
      if (method === 'GET' && path === planningSessions && ++listReads === 1) {
        listingStarted.resolve()
        await releaseListing.promise
      }
      return adminResponse<T>(response.status, response.json ?? null)
    })
    const store = useAdminStore.getState()
    const batch = store.createRecurringSessions(weeklyInput)
    let unsubscribe: (() => void) | undefined
    try {
      await listingStarted.promise
      if (mutation === 'creation') await valueOf(store.createSession(validSession))
      if (mutation === 'edit') {
        await valueOf(
          store.updateSession('session-web', { ...validSession, version: 1, room: 'Aula editada' })
        )
      }
      if (mutation === 'session deletion') await valueOf(store.deleteSession('session-web'))
      if (mutation === 'course deletion') await valueOf(store.deleteCourse('course-web'))

      const confirmed = useAdminStore.getState()
      const observed: ClassSession[][] = []
      unsubscribe = useAdminStore.subscribe(({ sessions }) => observed.push(sessions))
      releaseListing.resolve()
      if (mutation === 'course deletion') {
        expect(await batch).toEqual({ ok: false, error: 'errors.courseMissing' })
        expect(listReads).toBe(1)
        expect(useAdminStore.getState().courses.map(({ id }) => id)).toEqual(['course-design'])
        expect(useAdminStore.getState().sessions).toEqual(confirmed.sessions)
        expect(observed).toEqual([])
      } else {
        expect(await valueOf(batch)).toMatchObject({ candidateCount: 4, skippedCount: 1 })
        expect(listReads).toBe(2)
        const sessions = useAdminStore.getState().sessions
        expect(observed).toEqual([sessions])
        expect(sessions).toHaveLength(api.sessions.length)
        for (const saved of api.sessions)
          expect(sessions.find(({ id }) => id === saved.id)).toMatchObject({
            date: saved.date,
            room: saved.room,
            version: saved.version
          })
      }
    } finally {
      unsubscribe?.()
      releaseListing.resolve()
    }
  })
}

test('weekly preview is read-only and one atomic batch creates independent occurrences', async () => {
  const before = useAdminStore.getState()
  let writes = 0
  const unsubscribe = useAdminStore.subscribe(() => writes++)
  try {
    expect(await valueOf(previewRecurringSessions(before, weeklyInput))).toEqual({
      dates: weeklyDates,
      newDates: weeklyDates,
      candidateCount: 4,
      skippedCount: 0
    })
    expect(useAdminStore.getState()).toBe(before)
    expect(writes).toBe(0)
    const result = await valueOf(useAdminStore.getState().createRecurringSessions(weeklyInput))
    expect(writes).toBe(1)
    expect(result.sessions.map((session) => session.date)).toEqual(weeklyDates)
    expect(result).toMatchObject({ candidateCount: 4, skippedCount: 0 })
    expect(new Set(result.sessions.map((session) => session.id)).size).toBe(4)
    for (const session of result.sessions)
      expect(session).toMatchObject({
        courseId: 'course-web',
        organizationId: before.organization.id,
        startsAt: '09:00',
        endsAt: '11:00',
        room: 'Aula semanal',
        state: 'scheduled'
      })
    expect(useAdminStore.getState().people).toBe(before.people)
    expect(useAdminStore.getState().courses).toBe(before.courses)
    const [first, second, ...remaining] = result.sessions
    await valueOf(
      useAdminStore.getState().updateSession(first.id, {
        ...validSession,
        version: first.version,
        date: first.date,
        room: 'Cambio individual'
      })
    )
    await valueOf(useAdminStore.getState().deleteSession(second.id))
    expect(useAdminStore.getState().sessions.find((entry) => entry.id === first.id)?.room).toBe(
      'Cambio individual'
    )
    for (const session of remaining) expect(useAdminStore.getState().sessions).toContain(session)
    expect(useAdminStore.getState().sessions).toContain(before.sessions[0])
    const recreated = await valueOf(useAdminStore.getState().createRecurringSessions(weeklyInput))
    expect(recreated.sessions.map((session) => session.date)).toEqual([second.date])
    expect(recreated.sessions[0].id).not.toBe(second.id)
    expect(useAdminStore.getState().courses).toBe(before.courses)
  } finally {
    unsubscribe()
  }
})

test('save revalidates current duplicates; room does not distinguish them and resubmission never writes', async () => {
  await valueOf(previewRecurringSessions(useAdminStore.getState(), weeklyInput))
  await valueOf(
    useAdminStore
      .getState()
      .createSession({ ...validSession, date: weeklyDates[0], room: 'Otra aula' })
  )
  // Other courses and overlapping, unequal times must remain eligible.
  await valueOf(
    useAdminStore
      .getState()
      .createSession({ ...validSession, courseId: 'course-design', date: weeklyDates[1] })
  )
  await valueOf(
    useAdminStore
      .getState()
      .createSession({ ...validSession, date: weeklyDates[2], startsAt: '10:00', endsAt: '12:00' })
  )
  const preview = await valueOf(previewRecurringSessions(useAdminStore.getState(), weeklyInput))
  expect(preview).toMatchObject({
    candidateCount: 4,
    skippedCount: 1,
    newDates: weeklyDates.slice(1)
  })
  const created = await valueOf(useAdminStore.getState().createRecurringSessions(weeklyInput))
  expect(created.sessions.map((session) => session.date)).toEqual(weeklyDates.slice(1))
  expect(created).toMatchObject({ candidateCount: 4, skippedCount: 1 })
  const before = useAdminStore.getState()
  let writes = 0
  const unsubscribe = useAdminStore.subscribe(() => writes++)
  try {
    expect(
      await valueOf(
        useAdminStore.getState().createRecurringSessions({ ...weeklyInput, room: 'Tercera aula' })
      )
    ).toEqual({ sessions: [], candidateCount: 4, skippedCount: 4 })
    expect(useAdminStore.getState()).toBe(before)
    expect(writes).toBe(0)
  } finally {
    unsubscribe()
  }
})

for (const [index, patch] of [
  { startDate: '2026-02-29' },
  { endDate: '2026-04-31' },
  { startDate: '2026-2-01' },
  { startDate: '0000-01-01' },
  { startDate: '2026-11-12' },
  { weekdays: [] },
  { weekdays: [7] },
  { weekdays: [-1] },
  { weekdays: [1.5] },
  { weekdays: [NaN] },
  { weekdays: ['1'] },
  { weekdays: [null] },
  { weekdays: [true] },
  { weekdays: [1, undefined] },
  { weekdays: null },
  { startDate: '2026-11-02', endDate: '2026-11-02', weekdays: [2] },
  { startsAt: '24:00' },
  { startsAt: '9:00' },
  { endsAt: '09:60' },
  { endsAt: '09:00' },
  { endsAt: '08:59' },
  { room: ' ' },
  { courseId: 'missing' }
].entries()) {
  test(`invalid weekly batch ${index}: ${JSON.stringify(patch)} rejects preview and save without partial writes`, async () => {
    const input = { ...weeklyInput, ...patch } as RecurringSessionInput
    await expectRejectedWithoutWrite(() =>
      previewRecurringSessions(useAdminStore.getState(), input)
    )
    await expectRejectedWithoutWrite(() => useAdminStore.getState().createRecurringSessions(input))
  })
}

for (const currentPersonId of [null, 'missing', 'person-student-ana', 'person-teacher']) {
  test(`weekly save rechecks admin identity ${currentPersonId} after a valid preview`, async () => {
    await valueOf(previewRecurringSessions(useAdminStore.getState(), weeklyInput))
    useAdminStore.setState({ currentPersonId })
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().createRecurringSessions(weeklyInput)
    )
  })
}

for (const context of ['foreign course', 'foreign admin', 'inactive admin', 'deleted course']) {
  test(`weekly preview and save reject ${context} without writing`, async () => {
    await valueOf(previewRecurringSessions(useAdminStore.getState(), weeklyInput))
    const state = useAdminStore.getState()
    if (context === 'foreign course')
      useAdminStore.setState({
        courses: state.courses.map((course) =>
          course.id === weeklyInput.courseId ? { ...course, organizationId: 'elsewhere' } : course
        )
      })
    if (context === 'deleted course') await valueOf(state.deleteCourse(weeklyInput.courseId))
    if (context === 'foreign admin' || context === 'inactive admin')
      useAdminStore.setState({
        people: state.people.map((person) =>
          person.id === 'person-admin'
            ? {
                ...person,
                ...(context === 'foreign admin'
                  ? { organizationId: 'elsewhere' }
                  : { state: 'invited' as const })
              }
            : person
        )
      })
    await expectRejectedWithoutWrite(() =>
      previewRecurringSessions(useAdminStore.getState(), weeklyInput)
    )
    await expectRejectedWithoutWrite(() =>
      useAdminStore.getState().createRecurringSessions(weeklyInput)
    )
  })
}

test('preview, invalid and duplicate-only batches do not reserve IDs', async () => {
  const expectedFirst = (await valueOf(useAdminStore.getState().createSession(validSession))).id
  const expectedNext = (await valueOf(useAdminStore.getState().createSession(validSession))).id
  await openAdmin()
  await valueOf(previewRecurringSessions(useAdminStore.getState(), weeklyInput))
  await expectRejectedWithoutWrite(() =>
    useAdminStore.getState().createRecurringSessions({ ...weeklyInput, room: '' })
  )
  const first = await valueOf(
    useAdminStore.getState().createSession({ ...validSession, date: weeklyDates[0] })
  )
  expect(first.id).toBe(expectedFirst)
  const onlyExisting = { ...weeklyInput, endDate: weeklyDates[0] }
  expect(
    (await valueOf(useAdminStore.getState().createRecurringSessions(onlyExisting))).sessions
  ).toEqual([])
  const next = await valueOf(
    useAdminStore.getState().createRecurringSessions({
      ...weeklyInput,
      startDate: weeklyDates[1],
      endDate: weeklyDates[1]
    })
  )
  expect(next.sessions[0].id).toBe(expectedNext)
})

const calendarCases = [
  { startDate: '2026-11-02', endDate: '2026-11-02', weekdays: [1, 1], dates: ['2026-11-02'] },
  {
    startDate: '2028-02-28',
    endDate: '2028-03-01',
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    dates: ['2028-02-28', '2028-02-29', '2028-03-01']
  },
  {
    startDate: '2026-02-28',
    endDate: '2026-03-01',
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    dates: ['2026-02-28', '2026-03-01']
  },
  {
    startDate: '2026-12-31',
    endDate: '2027-01-02',
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    dates: ['2026-12-31', '2027-01-01', '2027-01-02']
  },
  {
    startDate: '2026-03-07',
    endDate: '2026-03-30',
    weekdays: [0],
    dates: ['2026-03-08', '2026-03-15', '2026-03-22', '2026-03-29']
  },
  {
    startDate: '2026-10-24',
    endDate: '2026-11-02',
    weekdays: [0],
    dates: ['2026-10-25', '2026-11-01']
  }
]

for (const zone of ['UTC', 'Europe/Madrid', 'America/New_York', 'Pacific/Kiritimati']) {
  test(`calendar dates remain inclusive across leap days, year boundaries and DST in ${zone}`, async () => {
    // Compile only this TS module inside an isolated Node process, so TZ is set before Date exists.
    const script = `
      const fs = require('node:fs');
      const Module = require('node:module');
      const ts = require(process.argv[1]);
      const filename = process.argv[2];
      const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
      }).outputText;
      const mod = new Module(filename);
      mod.filename = filename;
      mod.paths = Module._nodeModulePaths(require('node:path').dirname(filename));
      require.extensions['.ts'] = (child, childFilename) => {
        child._compile(ts.transpileModule(fs.readFileSync(childFilename, 'utf8'), {
          compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
        }).outputText, childFilename);
      };
      mod._compile(compiled, filename);
      const { useAdminStore, previewRecurringSessions } = mod.exports;
      useAdminStore.setState(JSON.parse(process.argv[5]));
      const input = JSON.parse(process.argv[3]);
      const cases = JSON.parse(process.argv[4]);
      console.log(JSON.stringify(cases.map(({ dates, ...patch }) => {
        const result = previewRecurringSessions(useAdminStore.getState(), { ...input, ...patch });
        if (!result.ok) throw new Error(result.error);
        return result.value.dates;
      })));
    `
    const result = execFileSync(
      process.execPath,
      [
        '-e',
        script,
        require.resolve('typescript'),
        require.resolve('../../web/src/admin/adminStore'),
        JSON.stringify(weeklyInput),
        JSON.stringify(calendarCases),
        JSON.stringify(adminData())
      ],
      { env: { ...process.env, TZ: zone }, timeout: 5000, encoding: 'utf8' }
    )
    expect(JSON.parse(result)).toEqual(calendarCases.map((entry) => entry.dates))
  })
}

test('366 candidates are accepted; 367 and huge year ranges reject before deduplication', async () => {
  const allDays = {
    ...weeklyInput,
    startDate: '2028-01-01',
    endDate: '2028-12-31',
    weekdays: [0, 1, 2, 3, 4, 5, 6]
  }
  const preview = await valueOf(previewRecurringSessions(useAdminStore.getState(), allDays))
  expect(preview.candidateCount).toBe(366)
  expect(preview.dates).toHaveLength(366)
  expect(preview.dates[0]).toBe('2028-01-01')
  expect(preview.dates[365]).toBe('2028-12-31')
  const created = await valueOf(useAdminStore.getState().createRecurringSessions(allDays))
  expect(created.sessions).toHaveLength(366)
  expect(new Set(created.sessions.map((session) => session.id)).size).toBe(366)
  for (const range of [
    { ...allDays, endDate: '2029-01-01' },
    { ...allDays, startDate: '0001-01-01', endDate: '9999-12-31' },
    { ...allDays, startDate: '0001-01-01', endDate: '9999-12-31', weekdays: [1] }
  ]) {
    const start = performance.now()
    await expectRejectedWithoutWrite(() =>
      previewRecurringSessions(useAdminStore.getState(), range)
    )
    await expectRejectedWithoutWrite(() => useAdminStore.getState().createRecurringSessions(range))
    expect(performance.now() - start).toBeLessThan(1000)
  }
})

// setAdminApi limpia la caché, así que la identidad se cambia después de cargar con el adaptador.
async function loadWithIdentity(
  identity: () => Promise<ApiResult<AdminSessionPerson | null>>,
  accessGrantedAtSignIn?: boolean
): Promise<void> {
  setAdminApi({ ...fakeAdminApi(api), accessGrantedAtSignIn, readSessionPerson: identity })
  await useAdminStore.getState().load()
}

test('a reentry hides the cached directory until the same administrator is confirmed', async () => {
  const activePerson = api.sessionPerson('profesor@atempo.test')!
  let identity: () => Promise<ApiResult<AdminSessionPerson | null>> = async () => ({
    ok: true,
    value: activePerson
  })
  await loadWithIdentity(() => identity())
  expect(useAdminStore.getState().loadState).toBe('ready')
  const identityStarted = Promise.withResolvers<void>()
  const confirmation = Promise.withResolvers<ApiResult<AdminSessionPerson | null>>()
  identity = () => {
    identityStarted.resolve()
    return confirmation.promise
  }
  const reentry = useAdminStore.getState().recheckAccess()
  await identityStarted.promise
  expect(useAdminStore.getState().loadState).toBe('checking-access')
  confirmation.resolve({ ok: true, value: activePerson })
  await reentry
  expect(useAdminStore.getState()).toMatchObject({
    loadState: 'ready',
    currentPersonId: 'person-admin'
  })
  expect(useAdminStore.getState().people.length).toBeGreaterThan(0)
})

for (const loss of ['role', 'organization', 'person'] as const) {
  test(`a reentry after a change of ${loss} empties the directory with permission-lost`, async () => {
    const activePerson = api.sessionPerson('profesor@atempo.test')!
    const changed: AdminSessionPerson =
      loss === 'role'
        ? { ...activePerson, roles: ['teacher'] }
        : loss === 'organization'
          ? { ...activePerson, organization_id: 'org-other' }
          : { ...activePerson, id: 'person-other-admin' }
    let identity: () => Promise<ApiResult<AdminSessionPerson | null>> = async () => ({
      ok: true,
      value: activePerson
    })
    await loadWithIdentity(() => identity())
    identity = async () => ({ ok: true, value: changed })
    await useAdminStore.getState().recheckAccess()
    expect(useAdminStore.getState()).toMatchObject({
      loadState: 'permission-lost',
      currentPersonId: null,
      people: [],
      courses: [],
      sessions: []
    })
  })
}

test('a reentry with a temporary identity failure keeps the session and retries after recovery', async () => {
  const activePerson = api.sessionPerson('profesor@atempo.test')!
  let identity: () => Promise<ApiResult<AdminSessionPerson | null>> = async () => ({
    ok: true,
    value: activePerson
  })
  await loadWithIdentity(() => identity())
  identity = async () => ({ ok: false, error: 'errors.connection', unauthenticated: false })
  await useAdminStore.getState().recheckAccess()
  expect(useAdminStore.getState().loadState).toBe('unavailable')
  identity = async () => ({ ok: true, value: activePerson })
  await useAdminStore.getState().recheckAccess()
  expect(useAdminStore.getState()).toMatchObject({
    loadState: 'ready',
    currentPersonId: 'person-admin'
  })
  expect(useAdminStore.getState().people.length).toBeGreaterThan(0)
})

test('a reentry with a confirmed expired session empties the cached directory', async () => {
  const activePerson = api.sessionPerson('profesor@atempo.test')!
  let identity: () => Promise<ApiResult<AdminSessionPerson | null>> = async () => ({
    ok: true,
    value: activePerson
  })
  await loadWithIdentity(() => identity())
  identity = async () => ({ ok: false, error: 'errors.session', unauthenticated: true })
  await useAdminStore.getState().recheckAccess()
  expect(useAdminStore.getState()).toMatchObject({
    loadState: 'signed-out',
    people: [],
    courses: []
  })
})

test('a first load after losing the role at sign-in reports permission-lost only for sign-in grants', async () => {
  const teacher = api.sessionPerson('lucia@neoland.example')!
  await loadWithIdentity(async () => ({ ok: true, value: teacher }), true)
  expect(useAdminStore.getState()).toMatchObject({
    loadState: 'permission-lost',
    people: [],
    courses: []
  })

  await loadWithIdentity(async () => ({ ok: true, value: teacher }))
  expect(useAdminStore.getState().loadState).toBe('without-organization')
})

const sameSchedule = {
  courseId: 'course-web',
  date: '2026-11-20',
  startsAt: '09:00',
  endsAt: '11:00'
}
const mySession: CreateSessionInput = { ...sameSchedule, room: 'Aula 4' }

function toClassSession(session: ApiSession): ClassSession {
  return {
    id: session.id,
    organizationId: session.organization_id,
    courseId: session.course_id,
    date: session.date,
    startsAt: session.starts_at,
    endsAt: session.ends_at,
    room: session.room,
    version: session.version,
    state: 'scheduled'
  }
}

type PlanningFaults = {
  // 'saved': el servidor guarda el siguiente alta única y la respuesta se pierde; 'unsaved': no la guarda.
  loseNextSession: 'saved' | 'unsaved' | null
  failNextListing: boolean
}

// Un solo API instalado por prueba: instalarlo otra vez vacía el store y los envíos pendientes.
function installPlanningFaults(): PlanningFaults {
  const faults: PlanningFaults = { loseNextSession: null, failNextListing: false }
  installPlanningApi(async <T>(...args: Parameters<AdminRequest>) => {
    const [path, method, body] = args
    if (faults.failNextListing && method === 'GET' && path === planningSessions) {
      faults.failNextListing = false
      return adminResponse<T>(503, { statusCode: 503, message: 'Unavailable' })
    }
    if (faults.loseNextSession !== null && method === 'POST' && path === planningSessions) {
      const saves = faults.loseNextSession === 'saved'
      faults.loseNextSession = null
      if (saves) api.handle(method, path, body)
      return connectionFailure
    }
    const response = api.handle(method, path, body)
    return adminResponse<T>(response.status, response.json ?? null)
  })
  return faults
}

function savedSessionsAt(schedule: typeof sameSchedule): ApiSession[] {
  return api.sessions.filter(
    (session) =>
      session.course_id === schedule.courseId &&
      session.date === schedule.date &&
      session.starts_at === schedule.startsAt &&
      session.ends_at === schedule.endsAt
  )
}

test('a lost single-session response is recovered by resubmitting with the saved session and its ID', async () => {
  installPlanningFaults().loseNextSession = 'saved'
  const lost = await useAdminStore.getState().createSession(mySession)
  expect(lost.ok).toBe(false)
  const [saved] = savedSessionsAt(sameSchedule)
  expect(saved.room).toBe('Aula 4')

  const retry = await valueOf(useAdminStore.getState().createSession(mySession))
  expect(retry).toEqual(toClassSession(saved))
  expect(savedSessionsAt(sameSchedule)).toHaveLength(1)
  expect(useAdminStore.getState().sessions.filter(({ id }) => id === saved.id)).toHaveLength(1)
})

test('a lost submission whose schedule now holds other data is a conflict and is not claimed as saved', async () => {
  installPlanningFaults().loseNextSession = 'unsaved'
  expect((await useAdminStore.getState().createSession(mySession)).ok).toBe(false)
  expect(savedSessionsAt(sameSchedule)).toHaveLength(0)
  // Otra persona ocupa el horario con otro aula: el reintento no puede tomarla como propia.
  expect(
    api.handle('POST', planningSessions, {
      date: sameSchedule.date,
      starts_at: sameSchedule.startsAt,
      ends_at: sameSchedule.endsAt,
      room: 'Aula 9'
    }).status
  ).toBe(201)

  const retry = await useAdminStore.getState().createSession(mySession)
  expect(retry).toEqual({
    ok: false,
    error: { server: 'El horario ya está ocupado en este curso.' }
  })
  const sessions = useAdminStore.getState().sessions
  expect(sessions.some(({ room }) => room === 'Aula 4')).toBe(false)
  expect(sessions.filter(({ room }) => room === 'Aula 9')).toHaveLength(1)
})

test('a competing submission with other data gets a conflict and the pending submission still recovers', async () => {
  const faults = installPlanningFaults()
  faults.loseNextSession = 'saved'
  expect((await useAdminStore.getState().createSession(mySession)).ok).toBe(false)
  const [saved] = savedSessionsAt(sameSchedule)

  const competitor = await useAdminStore.getState().createSession({ ...mySession, room: 'Aula 5' })
  expect(competitor.ok).toBe(false)
  expect(useAdminStore.getState().sessions.some(({ room }) => room === 'Aula 5')).toBe(false)
  expect(savedSessionsAt(sameSchedule)).toHaveLength(1)

  const retry = await valueOf(useAdminStore.getState().createSession(mySession))
  expect(retry.id).toBe(saved.id)
  expect(savedSessionsAt(sameSchedule)).toHaveLength(1)
})

test('a failed listing keeps a lost submission pending and a later retry recovers it', async () => {
  const faults = installPlanningFaults()
  faults.loseNextSession = 'saved'
  expect((await useAdminStore.getState().createSession(mySession)).ok).toBe(false)
  const [saved] = savedSessionsAt(sameSchedule)

  faults.failNextListing = true
  expect((await useAdminStore.getState().createSession(mySession)).ok).toBe(false)
  expect(useAdminStore.getState().sessions.some(({ id }) => id === saved.id)).toBe(false)

  const retry = await valueOf(useAdminStore.getState().createSession(mySession))
  expect(retry.id).toBe(saved.id)
  expect(savedSessionsAt(sameSchedule)).toHaveLength(1)
})

test('a lost submission edited on the server before the retry is a new submission that conflicts', async () => {
  installPlanningFaults().loseNextSession = 'saved'
  expect((await useAdminStore.getState().createSession(mySession)).ok).toBe(false)
  const [saved] = savedSessionsAt(sameSchedule)
  expect(
    api.handle('PATCH', `${planningSessions}/${saved.id}`, { version: 1, room: 'Aula 8' }).status
  ).toBe(200)

  expect(await useAdminStore.getState().createSession(mySession)).toEqual({
    ok: false,
    error: { server: 'El horario ya está ocupado en este curso.' }
  })
  // El listado del reintento muestra la sesión tal como quedó en el servidor, con su aula nueva.
  expect(useAdminStore.getState().sessions.find(({ id }) => id === saved.id)?.room).toBe('Aula 8')
  expect(savedSessionsAt(sameSchedule)).toHaveLength(1)
})

test('a lost submission deleted on the server before the retry is saved as a new session', async () => {
  installPlanningFaults().loseNextSession = 'saved'
  expect((await useAdminStore.getState().createSession(mySession)).ok).toBe(false)
  const [saved] = savedSessionsAt(sameSchedule)
  expect(api.handle('DELETE', `${planningSessions}/${saved.id}`).status).toBe(204)

  const retry = await valueOf(useAdminStore.getState().createSession(mySession))
  expect(retry.id).not.toBe(saved.id)
  expect(savedSessionsAt(sameSchedule)).toEqual([expect.objectContaining({ id: retry.id })])
})

test('a late batch response cannot restore a session deleted after the server saved the batch', async () => {
  const batchSaved = Promise.withResolvers<void>()
  const releaseBatch = Promise.withResolvers<void>()
  installPlanningApi(async <T>(...args: Parameters<AdminRequest>) => {
    const [path, method, body] = args
    const response = api.handle(method, path, body)
    if (method === 'POST' && path === `${planningSessions}/batch`) {
      batchSaved.resolve()
      await releaseBatch.promise
    }
    return adminResponse<T>(response.status, response.json ?? null)
  })
  const batch = useAdminStore.getState().createRecurringSessions(weeklyInput)
  await batchSaved.promise
  // La vista ya conoce las sesiones del lote, como tras leer el curso con el servidor.
  const created = api.sessions.filter(
    (session) => session.course_id === 'course-web' && weeklyDates.includes(session.date)
  )
  expect(created).toHaveLength(weeklyDates.length)
  useAdminStore.setState({
    sessions: [...useAdminStore.getState().sessions, ...created.map(toClassSession)]
  })
  const deletedId = created[0].id
  await valueOf(useAdminStore.getState().deleteSession(deletedId))

  const observed: string[][] = []
  const unsubscribe = useAdminStore.subscribe(({ sessions }) =>
    observed.push(sessions.map(({ id }) => id))
  )
  try {
    releaseBatch.resolve()
    expect(await valueOf(batch)).toMatchObject({ candidateCount: 4, skippedCount: 0 })
    const ids = useAdminStore.getState().sessions.map(({ id }) => id)
    expect(ids).not.toContain(deletedId)
    expect(ids).toEqual(expect.arrayContaining(created.slice(1).map(({ id }) => id)))
    expect(observed.some((snapshot) => snapshot.includes(deletedId))).toBe(false)
  } finally {
    unsubscribe()
    releaseBatch.resolve()
  }
})

test('a late batch whose new listing fails leaves its sessions unapplied and a retry recovers them', async () => {
  const batchSaved = Promise.withResolvers<void>()
  const releaseBatch = Promise.withResolvers<void>()
  let failListing = false
  installPlanningApi(async <T>(...args: Parameters<AdminRequest>) => {
    const [path, method, body] = args
    if (failListing && method === 'GET' && path === planningSessions) {
      failListing = false
      return adminResponse<T>(503, { statusCode: 503, message: 'Unavailable' })
    }
    const response = api.handle(method, path, body)
    if (method === 'POST' && path === `${planningSessions}/batch`) {
      batchSaved.resolve()
      await releaseBatch.promise
    }
    return adminResponse<T>(response.status, response.json ?? null)
  })
  const batch = useAdminStore.getState().createRecurringSessions(weeklyInput)
  await batchSaved.promise
  // Un alta posterior cambia el curso mientras el lote espera su respuesta.
  await valueOf(useAdminStore.getState().createSession(mySession))
  failListing = true
  releaseBatch.resolve()

  const late = await batch
  expect(late.ok).toBe(false)
  expect(useAdminStore.getState().sessions.some(({ date }) => weeklyDates.includes(date))).toBe(
    false
  )

  const retry = await valueOf(useAdminStore.getState().createRecurringSessions(weeklyInput))
  expect(retry).toMatchObject({ candidateCount: 4, skippedCount: 4 })
  expect(
    useAdminStore
      .getState()
      .sessions.filter(({ date }) => weeklyDates.includes(date))
      .map(({ id }) => id)
      .sort()
  ).toEqual(
    api.sessions
      .filter((session) => weeklyDates.includes(session.date))
      .map(({ id }) => id)
      .sort()
  )
})

// Conflictos de curso y de sesión, y reentradas con respuestas retenidas (Escenarios 2 y 5, CB-01 a CB-06).

type ServerFaults = {
  // Se ejecuta antes de la siguiente lectura de la ficha del curso: otra persona lo cambia o lo retira.
  beforeCourseRead: (() => void) | null
  // Retiene la respuesta de la siguiente lectura de la ficha hasta que el test la libera.
  holdCourseRead: (() => Promise<void>) | null
  courseReadFailure: { status: number; message: string } | null
  // Cada lectura de la ficha responde con este fallo hasta que el test lo quita.
  courseReadsFailing: { status: number; message: string } | null
  failNextPeopleRead: boolean
  // Retiene la lectura de personas hasta que el test la libera.
  holdPeopleRead: (() => Promise<void>) | null
  // Lecturas de la identidad: un 403 tiene que volver a comprobar el acceso.
  identityReads: number
}

// El fake responde a las escrituras; las fallas y las esperas se inyectan en las lecturas.
function installServerApi(): ServerFaults {
  const faults: ServerFaults = {
    beforeCourseRead: null,
    holdCourseRead: null,
    courseReadFailure: null,
    courseReadsFailing: null,
    failNextPeopleRead: false,
    holdPeopleRead: null,
    identityReads: 0
  }
  const loaded = useAdminStore.getState()
  const base = fakeAdminApi(api)
  setAdminApi({
    ...base,
    readSessionPerson: async (signal) => {
      faults.identityReads += 1
      return base.readSessionPerson(signal)
    },
    listPeople: async (organizationId) => {
      // La respuesta se toma antes de la espera: llega con los datos que tenía el servidor al responder.
      const response = base.listPeople(organizationId)
      const hold = faults.holdPeopleRead
      faults.holdPeopleRead = null
      if (hold) await hold()
      if (!faults.failNextPeopleRead) return response
      faults.failNextPeopleRead = false
      return connectionFailure
    },
    planning: createPlanningApi(async <T>(...args: Parameters<AdminRequest>) => {
      const [path, method, body] = args
      const isCourseRead = method === 'GET' && path === `${planningCourse}?view=planning`
      if (isCourseRead) {
        const beforeRead = faults.beforeCourseRead
        faults.beforeCourseRead = null
        beforeRead?.()
      }
      if (isCourseRead && faults.courseReadFailure) {
        const { status, message } = faults.courseReadFailure
        faults.courseReadFailure = null
        return adminResponse<T>(status, { statusCode: status, message })
      }
      if (isCourseRead && faults.courseReadsFailing) {
        const { status, message } = faults.courseReadsFailing
        return adminResponse<T>(status, { statusCode: status, message })
      }
      // La respuesta se toma del servidor antes de la espera: así llega con el estado de ese momento.
      const response = api.handle(method, path, body)
      if (isCourseRead && faults.holdCourseRead) {
        const hold = faults.holdCourseRead
        faults.holdCourseRead = null
        await hold()
      }
      return adminResponse<T>(response.status, response.json ?? null)
    })
  })
  useAdminStore.setState(loaded)
  return faults
}

// Otra sesión cambia el curso en el servidor y da de alta a una persona que la vista no conoce.
function changeCourseElsewhere(): string {
  const invited = api.handle('POST', `/organizations/${api.organization.id}/people`, {
    first_name: 'Luisa',
    last_name: 'Externa',
    identification_document: 'Z0000001',
    email: 'luisa.externa@neoland.example',
    role: 'student'
  })
  expect(invited.status).toBe(201)
  const newId = (invited.json as { id: string }).id
  const course = api.courses.find(({ id }) => id === 'course-web')!
  const changed = api.handle('PATCH', `${planningCourse}?view=planning`, {
    name: 'Curso cambiado en otro sitio',
    student_ids: [...course.student_ids, newId],
    version: course.version
  })
  expect(changed.status).toBe(200)
  return newId
}

const staleCourseEdit = { ...validCourse, name: 'Curso local', version: 1 }

test('a course changed elsewhere reports the conflict, shows its current roster and saves the next edit', async () => {
  installServerApi()
  const newId = changeCourseElsewhere()
  expect(await useAdminStore.getState().updateCourse('course-web', staleCourseEdit)).toEqual({
    ok: false,
    error: 'errors.courseVersionConflict'
  })
  const reread = useAdminStore.getState()
  const course = reread.courses.find(({ id }) => id === 'course-web')!
  expect(course).toMatchObject({ name: 'Curso cambiado en otro sitio', version: 2 })
  expect(course.studentIds).toEqual(['person-student-ana', 'person-student-luis', newId])
  expect(reread.people.some(({ id }) => id === newId)).toBe(true)

  const edited = await valueOf(
    useAdminStore.getState().updateCourse('course-web', {
      name: 'Curso local',
      teacherId: course.teacherId,
      studentIds: course.studentIds,
      version: course.version
    })
  )
  expect(edited).toMatchObject({
    name: 'Curso local',
    studentIds: ['person-student-ana', 'person-student-luis', newId],
    version: 3
  })
})

test('a session changed elsewhere reports the conflict and the next edit from the reread version is saved', async () => {
  installServerApi()
  const current = useAdminStore.getState().sessions.find(({ id }) => id === 'session-web')!
  expect(
    api.handle('PATCH', `${planningSessions}/session-web`, {
      room: 'Aula del servidor',
      version: current.version
    }).status
  ).toBe(200)
  const schedule = {
    courseId: current.courseId,
    date: current.date,
    startsAt: current.startsAt,
    endsAt: current.endsAt
  }
  expect(
    await useAdminStore.getState().updateSession('session-web', {
      ...schedule,
      room: 'Aula local',
      version: current.version
    })
  ).toEqual({ ok: false, error: 'errors.sessionVersionConflict' })
  expect(useAdminStore.getState().sessions.find(({ id }) => id === 'session-web')).toMatchObject({
    room: 'Aula del servidor',
    version: current.version + 1
  })

  const saved = await valueOf(
    useAdminStore.getState().updateSession('session-web', {
      ...schedule,
      room: 'Aula local',
      version: current.version + 1
    })
  )
  expect(saved).toMatchObject({ room: 'Aula local', version: current.version + 2 })
})

test('a failed reread after a course conflict keeps the cached course and the conflict until a later save rereads', async () => {
  const faults = installServerApi()
  const newId = changeCourseElsewhere()
  const before = useAdminStore.getState().courses.find(({ id }) => id === 'course-web')!
  faults.failNextPeopleRead = true
  expect(await useAdminStore.getState().updateCourse('course-web', staleCourseEdit)).toEqual({
    ok: false,
    error: 'errors.courseVersionConflict'
  })
  expect(useAdminStore.getState().courses.find(({ id }) => id === 'course-web')).toEqual(before)
  expect(useAdminStore.getState().people.some(({ id }) => id === newId)).toBe(false)

  expect(await useAdminStore.getState().updateCourse('course-web', staleCourseEdit)).toEqual({
    ok: false,
    error: 'errors.courseVersionConflict'
  })
  expect(useAdminStore.getState().courses.find(({ id }) => id === 'course-web')).toMatchObject({
    name: 'Curso cambiado en otro sitio',
    version: 2
  })
  expect(useAdminStore.getState().people.some(({ id }) => id === newId)).toBe(true)
})

test('a course removed before its reread leaves the view with its sessions and is reported as missing', async () => {
  const faults = installServerApi()
  changeCourseElsewhere()
  faults.beforeCourseRead = () => {
    api.handle('DELETE', `${planningCourse}?view=planning`)
  }
  expect(await useAdminStore.getState().updateCourse('course-web', staleCourseEdit)).toEqual({
    ok: false,
    error: 'errors.courseMissing'
  })
  expect(useAdminStore.getState().courses.some(({ id }) => id === 'course-web')).toBe(false)
  expect(useAdminStore.getState().sessions.some(({ courseId }) => courseId === 'course-web')).toBe(
    false
  )
})

// Solo el nombre: el curso abierto se llamaba «AI Engineering» y la API lo sigue llamando así.
const renameOnlyCourseEdit = { name: 'Curso local', version: 1, openingName: 'AI Engineering' }

test('a rename-only edit of a course removed before its reread is reported as missing', async () => {
  const faults = installServerApi()
  changeCourseElsewhere()
  faults.beforeCourseRead = () => {
    api.handle('DELETE', `${planningCourse}?view=planning`)
  }
  expect(await useAdminStore.getState().updateCourse('course-web', renameOnlyCourseEdit)).toEqual({
    ok: false,
    error: 'errors.courseMissing'
  })
  expect(useAdminStore.getState().courses.some(({ id }) => id === 'course-web')).toBe(false)
  expect(useAdminStore.getState().sessions.some(({ courseId }) => courseId === 'course-web')).toBe(
    false
  )
})

test('a rename-only edit whose course reread fails temporarily keeps the cached course and reports the conflict', async () => {
  const faults = installServerApi()
  changeCourseElsewhere()
  const before = useAdminStore.getState().courses.find(({ id }) => id === 'course-web')!
  faults.courseReadsFailing = { status: 503, message: 'Unavailable' }
  expect(await useAdminStore.getState().updateCourse('course-web', renameOnlyCourseEdit)).toEqual({
    ok: false,
    error: 'errors.courseVersionConflict'
  })
  expect(useAdminStore.getState().courses.find(({ id }) => id === 'course-web')).toEqual(before)
})

for (const failure of [
  { status: 401, message: 'Unauthorized' },
  { status: 403, message: 'Forbidden' }
]) {
  test(`a course reread answered ${failure.status} follows the usual treatment of that answer`, async () => {
    const faults = installServerApi()
    changeCourseElsewhere()
    faults.courseReadFailure = failure
    expect((await useAdminStore.getState().updateCourse('course-web', staleCourseEdit)).ok).toBe(
      false
    )
    if (failure.status === 401) {
      expect(useAdminStore.getState()).toMatchObject({
        loadState: 'signed-out',
        courses: [],
        people: []
      })
      return
    }
    // Un 403 vuelve a comprobar el acceso y, con la identidad confirmada, deja las fichas.
    expect(faults.identityReads).toBeGreaterThan(0)
    await expect.poll(() => useAdminStore.getState().loadState).toBe('ready')
    expect(useAdminStore.getState().courses.length).toBeGreaterThan(0)
  })
}

test('a course reread that finishes after clear changes nothing', async () => {
  const faults = installServerApi()
  changeCourseElsewhere()
  const readStarted = Promise.withResolvers<void>()
  const releaseRead = Promise.withResolvers<void>()
  faults.holdCourseRead = async () => {
    readStarted.resolve()
    await releaseRead.promise
  }
  const pending = useAdminStore.getState().updateCourse('course-web', staleCourseEdit)
  try {
    await readStarted.promise
    useAdminStore.getState().clear()
  } finally {
    releaseRead.resolve()
  }
  expect(await pending).toEqual({ ok: false, error: 'errors.closed' })
  expect(useAdminStore.getState()).toMatchObject({
    loadState: 'idle',
    courses: [],
    people: [],
    sessions: []
  })
})

test('a course reread that finishes after the course was retired does not return it to the view', async () => {
  const faults = installServerApi()
  changeCourseElsewhere()
  const readStarted = Promise.withResolvers<void>()
  const releaseRead = Promise.withResolvers<void>()
  faults.holdCourseRead = async () => {
    readStarted.resolve()
    await releaseRead.promise
  }
  const pending = useAdminStore.getState().updateCourse('course-web', staleCourseEdit)
  try {
    await readStarted.promise
    await valueOf(useAdminStore.getState().deleteCourse('course-web'))
  } finally {
    releaseRead.resolve()
  }
  expect(await pending).toEqual({ ok: false, error: 'errors.courseVersionConflict' })
  expect(useAdminStore.getState().courses.some(({ id }) => id === 'course-web')).toBe(false)
})

test('an identity answer that arrives after clear changes nothing', async () => {
  const activePerson = api.sessionPerson('profesor@atempo.test')!
  let identity: () => Promise<ApiResult<AdminSessionPerson | null>> = async () => ({
    ok: true,
    value: activePerson
  })
  await loadWithIdentity(() => identity())
  const identityStarted = Promise.withResolvers<void>()
  const confirmation = Promise.withResolvers<ApiResult<AdminSessionPerson | null>>()
  identity = () => {
    identityStarted.resolve()
    return confirmation.promise
  }
  const reentry = useAdminStore.getState().recheckAccess()
  await identityStarted.promise
  useAdminStore.getState().clear()
  confirmation.resolve({ ok: true, value: activePerson })
  await reentry
  expect(useAdminStore.getState()).toMatchObject({
    loadState: 'idle',
    currentPersonId: null,
    people: [],
    courses: [],
    sessions: []
  })
})

test('a write pending at reentry is shown after reentry when the API confirms it for the same identity', async () => {
  const activePerson = api.sessionPerson('profesor@atempo.test')!
  let identity: () => Promise<ApiResult<AdminSessionPerson | null>> = async () => ({
    ok: true,
    value: activePerson
  })
  const base = fakeAdminApi(api)
  const writeStarted = Promise.withResolvers<void>()
  const releaseWrite = Promise.withResolvers<void>()
  setAdminApi({
    ...base,
    readSessionPerson: () => identity(),
    invitePerson: async (organizationId, fields) => {
      writeStarted.resolve()
      await releaseWrite.promise
      return base.invitePerson(organizationId, fields)
    }
  })
  await useAdminStore.getState().load()
  expect(useAdminStore.getState().loadState).toBe('ready')

  const invitee = personInput({
    name: 'Persona Reentrada',
    email: 'persona.reentrada@neoland.example',
    role: 'student'
  })
  const write = useAdminStore.getState().invitePerson(invitee)
  await writeStarted.promise
  const identityStarted = Promise.withResolvers<void>()
  const confirmation = Promise.withResolvers<ApiResult<AdminSessionPerson | null>>()
  identity = () => {
    identityStarted.resolve()
    return confirmation.promise
  }
  const reentry = useAdminStore.getState().recheckAccess()
  await identityStarted.promise
  expect(useAdminStore.getState().loadState).toBe('checking-access')

  releaseWrite.resolve()
  expect((await write).ok).toBe(true)
  confirmation.resolve({ ok: true, value: activePerson })
  await reentry
  expect(useAdminStore.getState()).toMatchObject({
    loadState: 'ready',
    currentPersonId: 'person-admin'
  })
  expect(useAdminStore.getState().people.some(({ email }) => email === invitee.email)).toBe(true)
})

test('a person added during the reread leaves the roster from the reread saveable', async () => {
  const faults = installServerApi()
  const newId = changeCourseElsewhere()
  const readStarted = Promise.withResolvers<void>()
  const releaseRead = Promise.withResolvers<void>()
  faults.holdPeopleRead = async () => {
    readStarted.resolve()
    await releaseRead.promise
  }
  const pending = useAdminStore.getState().updateCourse('course-web', staleCourseEdit)
  await readStarted.promise
  const localInvitee = personInput({
    name: 'Persona Local',
    email: 'persona.local@neoland.example',
    role: 'student'
  })
  await valueOf(useAdminStore.getState().invitePerson(localInvitee))
  releaseRead.resolve()
  expect(await pending).toEqual({ ok: false, error: 'errors.courseVersionConflict' })

  const course = useAdminStore.getState().courses.find(({ id }) => id === 'course-web')!
  expect(course.studentIds).toContain(newId)
  expect(useAdminStore.getState().people.some(({ id }) => id === newId)).toBe(true)
  await valueOf(
    useAdminStore.getState().updateCourse('course-web', {
      name: course.name,
      teacherId: course.teacherId,
      studentIds: course.studentIds,
      version: course.version
    })
  )
})

test('a person edited during the reread keeps the edit over the older reread', async () => {
  const faults = installServerApi()
  changeCourseElsewhere()
  const readStarted = Promise.withResolvers<void>()
  const releaseRead = Promise.withResolvers<void>()
  faults.holdPeopleRead = async () => {
    readStarted.resolve()
    await releaseRead.promise
  }
  const pending = useAdminStore.getState().updateCourse('course-web', staleCourseEdit)
  await readStarted.promise
  const ana = useAdminStore.getState().people.find(({ id }) => id === 'person-student-ana')!
  await valueOf(
    useAdminStore.getState().updatePerson(ana.id, {
      ...ana,
      role: 'student',
      firstName: 'Ana Editada'
    })
  )
  releaseRead.resolve()
  expect(await pending).toEqual({ ok: false, error: 'errors.courseVersionConflict' })
  expect(useAdminStore.getState().people.find(({ id }) => id === ana.id)).toMatchObject({
    firstName: 'Ana Editada'
  })

  const course = useAdminStore.getState().courses.find(({ id }) => id === 'course-web')!
  await valueOf(
    useAdminStore.getState().updateCourse('course-web', {
      name: course.name,
      teacherId: course.teacherId,
      studentIds: course.studentIds,
      version: course.version
    })
  )
})

test('a person deleted during the reread does not come back from the reread', async () => {
  const faults = installServerApi()
  changeCourseElsewhere()
  const readStarted = Promise.withResolvers<void>()
  const releaseRead = Promise.withResolvers<void>()
  faults.holdPeopleRead = async () => {
    readStarted.resolve()
    await releaseRead.promise
  }
  const pending = useAdminStore.getState().updateCourse('course-web', staleCourseEdit)
  await readStarted.promise
  await expect(useAdminStore.getState().deletePerson('person-student-luis')).resolves.toMatchObject(
    { ok: true }
  )
  releaseRead.resolve()
  expect(await pending).toEqual({ ok: false, error: 'errors.courseVersionConflict' })
  expect(useAdminStore.getState().people.some(({ id }) => id === 'person-student-luis')).toBe(false)

  const course = useAdminStore.getState().courses.find(({ id }) => id === 'course-web')!
  expect(course.studentIds).not.toContain('person-student-luis')
  await valueOf(
    useAdminStore.getState().updateCourse('course-web', {
      name: course.name,
      teacherId: course.teacherId,
      studentIds: course.studentIds,
      version: course.version
    })
  )
})
