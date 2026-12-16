import { create } from 'zustand'
import {
  connectionFailure,
  httpAdminApi,
  type AdminApi,
  type AdminPlanningApi,
  type AdminSessionPerson,
  type ApiCourse,
  type ApiCourseFields,
  type ApiCoursePatch,
  type ApiOrganization,
  type ApiPerson,
  type ApiPersonFields,
  type ApiResult,
  type ApiSession,
  type ApiSessionFields
} from './adminApi'
import type { AdminError } from './adminText'
import type { InvitationDeliveryStatus } from '../shared/apiPerson'
import { isValidDocument, isValidEmail, normalizeDocument } from '../shared/identity'

type ApiFailure = Extract<ApiResult<unknown>, { ok: false }>

// Los campos siguen la tabla person de postgres/init/01_schema.sql. name es el nombre completo para las tablas.
export type Person = {
  id: string
  organizationId: string
  name: string
  firstName: string
  lastName: string
  identificationDocument: string
  email: string
  birthDate: string
  phone: string
  roles: ('admin' | 'teacher' | 'student')[]
  state: 'active' | 'invited'
  invitationDeliveryStatus?: InvitationDeliveryStatus
  invitationExpired?: boolean
}

export type Course = {
  id: string
  organizationId: string
  name: string
  teacherId: string
  teacherIds?: string[]
  studentIds: string[]
  version: number
}

export type ClassSession = {
  id: string
  organizationId: string
  courseId: string
  date: string
  startsAt: string
  endsAt: string
  room: string
  version: number
  state: 'scheduled'
}

type MutationFailure = { ok: false; error: AdminError }
export type MutationResult<T> = { ok: true; value: T } | MutationFailure
type CourseCreationResult =
  | { ok: true; value: Course }
  | (MutationFailure & { confirmationPending?: boolean; validationRejected?: boolean })
export type InvitePersonInput = {
  firstName: string
  lastName: string
  identificationDocument: string
  email: string
  birthDate: string
  phone: string
  role: 'teacher' | 'student'
}
// Solo el admin cambia su propia cuenta, y lo único que decide de su rol es si también da clase.
export type UpdateAdminInput = Omit<InvitePersonInput, 'role'> & { teaches: boolean }
export type CreateCourseInput = {
  name: string
  teacherId: string
  teacherIds?: string[]
  studentIds: string[]
}
type CourseCreationAttempt = { key: string; retry?: boolean }
type UpdateCourseInput = Partial<CreateCourseInput> & { version: number; openingName?: string }
export type CreateSessionInput = {
  courseId: string
  date: string
  startsAt: string
  endsAt: string
  room: string
}
type UpdateSessionInput = CreateSessionInput & { version: number }

export type RecurringSessionInput = Omit<CreateSessionInput, 'date'> & {
  startDate: string
  endDate: string
  weekdays: number[]
}
export type RecurringSessionPreview = {
  dates: string[]
  newDates: string[]
  candidateCount: number
  skippedCount: number
}
export type RecurringSessionResult = {
  sessions: ClassSession[]
  candidateCount: number
  skippedCount: number
}

export type AdminData = {
  organization: { id: string; name: string; taxId: string }
  people: Person[]
  courses: Course[]
  sessions: ClassSession[]
  currentPersonId: string | null
}

export type LoadState =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'without-organization'
  | 'unavailable'
  | 'checking-access'
  | 'permission-lost'
  | 'signed-out'

export type AdminStore = AdminData & {
  loadState: LoadState
  invitationsInFlight: string[]
  load: () => Promise<void>
  recheckAccess: () => Promise<void>
  clear: () => void
  invitePerson: (input: InvitePersonInput) => Promise<MutationResult<Person>>
  retryPersonInvitation: (id: string) => Promise<MutationResult<Person>>
  refreshPersonInvitation: (id: string) => Promise<MutationResult<Person>>
  createCourse: (
    input: CreateCourseInput,
    attempt?: CourseCreationAttempt
  ) => Promise<CourseCreationResult>
  createSession: (input: CreateSessionInput) => Promise<MutationResult<ClassSession>>
  createRecurringSessions: (
    input: RecurringSessionInput
  ) => Promise<MutationResult<RecurringSessionResult>>
  updatePerson: (id: string, input: InvitePersonInput) => Promise<MutationResult<Person>>
  updateAdmin: (input: UpdateAdminInput) => Promise<MutationResult<Person>>
  deletePerson: (id: string) => Promise<MutationResult<null>>
  updateCourse: (id: string, input: UpdateCourseInput) => Promise<MutationResult<Course>>
  deleteCourse: (id: string) => Promise<MutationResult<null>>
  updateSession: (id: string, input: UpdateSessionInput) => Promise<MutationResult<ClassSession>>
  deleteSession: (id: string) => Promise<MutationResult<null>>
}

function emptyData(): AdminData {
  return {
    organization: { id: '', name: '', taxId: '' },
    currentPersonId: null,
    people: [],
    courses: [],
    sessions: []
  }
}

let api: AdminApi = httpAdminApi

export function setAdminApi(next: AdminApi): void {
  if (api === next) return
  api = next
  useAdminStore.getState().clear()
}

export function toPerson(person: ApiPerson): Person {
  return {
    id: person.id,
    organizationId: person.organization_id,
    name: `${person.first_name} ${person.last_name}`,
    firstName: person.first_name,
    lastName: person.last_name,
    identificationDocument: person.identification_document,
    email: person.email,
    birthDate: person.birth_date ?? '',
    phone: person.phone ?? '',
    roles: person.roles.map((role) => (role === 'organization_admin' ? 'admin' : role)),
    state: person.invitation_status === 'pending' ? 'invited' : 'active',
    ...(person.invitation_status === 'pending' && person.invitation_delivery_status !== undefined
      ? { invitationDeliveryStatus: person.invitation_delivery_status }
      : {}),
    ...(person.invitation_status === 'pending' && person.invitation_expired !== undefined
      ? { invitationExpired: person.invitation_expired }
      : {})
  }
}

function toOrganization(organization: ApiOrganization): AdminData['organization'] {
  return { id: organization.id, name: organization.name, taxId: organization.tax_id }
}

function toCourse(course: ApiCourse): Course {
  return {
    id: course.id,
    organizationId: course.organization_id,
    name: course.name,
    teacherId: course.teacher_id,
    ...(course.teacher_ids?.length ? { teacherIds: [...course.teacher_ids] } : {}),
    studentIds: [...course.student_ids],
    version: course.version
  }
}

export function courseTeacherIds(course: Pick<Course, 'teacherId' | 'teacherIds'>): string[] {
  return course.teacherIds ?? [course.teacherId]
}

// Por cada id manda la caché si la persona cambió durante la lectura (alta, edición o borrado).
function mergeReadPeople(known: Person[], cached: Person[], read: Person[]): Person[] {
  const knownById = new Map(known.map((person) => [person.id, person]))
  const cachedById = new Map(cached.map((person) => [person.id, person]))
  const readIds = new Set(read.map((person) => person.id))
  const changedInCache = (id: string): boolean => knownById.get(id) !== cachedById.get(id)
  const fromRead = read.flatMap((person) => {
    if (!changedInCache(person.id)) return [person]
    const cachedPerson = cachedById.get(person.id)
    return cachedPerson ? [cachedPerson] : []
  })
  const addedToCache = cached.filter(
    (person) => !readIds.has(person.id) && changedInCache(person.id)
  )
  return [...fromRead, ...addedToCache]
}

export function courseTeachers(course: Course, people: Person[]): Person[] {
  return courseTeacherIds(course).flatMap((id) =>
    people.filter((person) => person.id === id && person.organizationId === course.organizationId)
  )
}

function confirmsCourseCreation(course: ApiCourse, organizationId: string): boolean {
  return (
    typeof course?.id === 'string' &&
    course.id !== '' &&
    course.organization_id === organizationId &&
    typeof course.name === 'string' &&
    typeof course.teacher_id === 'string' &&
    (course.teacher_ids === undefined ||
      (Array.isArray(course.teacher_ids) &&
        course.teacher_ids[0] === course.teacher_id &&
        course.teacher_ids.every((id) => typeof id === 'string'))) &&
    Array.isArray(course.student_ids) &&
    course.student_ids.every((id) => typeof id === 'string') &&
    Number.isSafeInteger(course.version) &&
    course.version > 0
  )
}

function toSession(session: ApiSession): ClassSession {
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

function sessionsMatchCourse(sessions: ApiSession[], course: Course): boolean {
  return (
    Array.isArray(sessions) &&
    sessions.every(
      (session) =>
        session.course_id === course.id && session.organization_id === course.organizationId
    )
  )
}

function toApiCourseFields(course: CreateCourseInput): ApiCourseFields {
  return {
    name: course.name,
    teacher_id: course.teacherId,
    ...(course.teacherIds ? { teacher_ids: course.teacherIds } : {}),
    student_ids: course.studentIds
  }
}

function toApiSessionFields(session: CreateSessionInput): ApiSessionFields {
  return {
    date: session.date,
    starts_at: session.startsAt,
    ends_at: session.endsAt,
    room: session.room
  }
}

function saveById<T extends { id: string }>(entries: T[], saved: T): T[] {
  return entries.some((entry) => entry.id === saved.id)
    ? entries.map((entry) => (entry.id === saved.id ? saved : entry))
    : [...entries, saved]
}

function toApiFields(person: PersonData): ApiPersonFields {
  return {
    first_name: person.firstName,
    last_name: person.lastName,
    identification_document: person.identificationDocument,
    email: person.email,
    birth_date: person.birthDate === '' ? null : person.birthDate,
    phone: person.phone === '' ? null : person.phone
  }
}

function adminError(state: AdminData): AdminError | null {
  const person = state.people.find((entry) => entry.id === state.currentPersonId)
  if (
    !person ||
    person.organizationId !== state.organization.id ||
    person.state !== 'active' ||
    !person.roles.includes('admin')
  ) {
    return 'errors.signInAsAdmin'
  }
  return null
}

function isActiveAdministrator(person: AdminSessionPerson | null): person is AdminSessionPerson {
  return person?.invitation_status === 'active' && person.roles.includes('organization_admin')
}

function cleanText(value: string): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isValidDate(value: string): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (year < 1 || month < 1 || month > 12 || day < 1) return false
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day <= daysInMonth[month - 1]
}

function isValidTime(value: string): boolean {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

type PersonData = Pick<
  Person,
  'name' | 'firstName' | 'lastName' | 'identificationDocument' | 'email' | 'birthDate' | 'phone'
>

function today(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

function validatePerson(
  state: AdminData,
  input: Omit<InvitePersonInput, 'role'>,
  excludedId?: string
): MutationResult<PersonData> {
  const firstName = cleanText(input.firstName)
  const lastName = cleanText(input.lastName)
  const identificationDocument = normalizeDocument(input.identificationDocument)
  const email = cleanText(input.email).toLowerCase()
  const birthDate = cleanText(input.birthDate)
  const phone = cleanText(input.phone)
  if (!firstName) return { ok: false, error: 'errors.firstName' }
  if (!lastName) return { ok: false, error: 'errors.lastName' }
  if (!isValidDocument(identificationDocument)) return { ok: false, error: 'errors.document' }
  if (!isValidEmail(email)) return { ok: false, error: 'errors.email' }
  if (birthDate && (!isValidDate(birthDate) || birthDate > today()))
    return { ok: false, error: 'errors.birthDate' }
  if (phone && !/^\+?[0-9 ]{6,20}$/.test(phone))
    return {
      ok: false,
      error: 'errors.phone'
    }
  const others = state.people.filter(
    (person) => person.id !== excludedId && person.organizationId === state.organization.id
  )
  if (others.some((person) => person.identificationDocument === identificationDocument))
    return {
      ok: false,
      error: 'errors.documentTaken'
    }
  if (others.some((person) => person.email.trim().toLowerCase() === email))
    return {
      ok: false,
      error: 'errors.emailTaken'
    }
  return {
    ok: true,
    value: {
      name: `${firstName} ${lastName}`,
      firstName,
      lastName,
      identificationDocument,
      email,
      birthDate,
      phone
    }
  }
}

function isRole(role: unknown): role is 'teacher' | 'student' {
  return role === 'teacher' || role === 'student'
}

export function isCourseStudent(person: Person, organizationId: string): boolean {
  return (
    person.organizationId === organizationId &&
    person.roles.includes('student') &&
    !person.roles.includes('teacher') &&
    !person.roles.includes('admin')
  )
}

function validateCourse(
  state: AdminData,
  input: CreateCourseInput
): MutationResult<CreateCourseInput> {
  const name = cleanText(input.name)
  if (!name) return { ok: false, error: 'errors.courseName' }
  const teacherIds = courseTeacherIds(input)
  if (input.teacherId !== teacherIds[0]) return { ok: false, error: 'errors.courseTeacher' }
  const teacherError = validateCourseTeachers(state, teacherIds)
  if (teacherError) return { ok: false, error: teacherError }
  const studentError = validateCourseStudents(state, input.studentIds)
  if (studentError) return { ok: false, error: studentError }
  return {
    ok: true,
    value: {
      name,
      teacherId: input.teacherId,
      ...(input.teacherIds ? { teacherIds: [...teacherIds] } : {}),
      studentIds: [...input.studentIds]
    }
  }
}

function validateCourseTeachers(state: AdminData, teacherIds: string[]): AdminError | null {
  if (
    teacherIds.length === 0 ||
    new Set(teacherIds).size !== teacherIds.length ||
    teacherIds.some(
      (id) =>
        !state.people.some(
          (person) =>
            person.id === id &&
            person.organizationId === state.organization.id &&
            person.roles.includes('teacher') &&
            !person.roles.includes('student')
        )
    )
  )
    return 'errors.courseTeacher'
  return null
}

function validateCourseStudents(state: AdminData, studentIds: string[]): AdminError | null {
  if (!Array.isArray(studentIds)) return 'errors.courseStudents'
  if (new Set(studentIds).size !== studentIds.length) return 'errors.repeatedStudents'
  if (
    studentIds.some(
      (id) =>
        !state.people.some(
          (person) => person.id === id && isCourseStudent(person, state.organization.id)
        )
    )
  )
    return 'errors.organizationStudents'
  return null
}

function validateCourseEdit(
  state: AdminData,
  input: UpdateCourseInput
): MutationResult<ApiCoursePatch> {
  const fields: ApiCoursePatch = { version: input.version }
  if (input.name !== undefined) {
    const name = cleanText(input.name)
    if (!name) return { ok: false, error: 'errors.courseName' }
    fields.name = name
  }
  if (input.teacherId !== undefined || input.teacherIds !== undefined) {
    const teacherIds = input.teacherIds ?? [input.teacherId ?? '']
    const error = validateCourseTeachers(state, teacherIds)
    if (error) return { ok: false, error }
    if (input.teacherId !== undefined && input.teacherId !== teacherIds[0])
      return { ok: false, error: 'errors.courseTeacher' }
    fields.teacher_id = teacherIds[0]
    if (teacherIds.length > 1) fields.teacher_ids = [...teacherIds]
  }
  if (input.studentIds !== undefined) {
    const error = validateCourseStudents(state, input.studentIds)
    if (error) return { ok: false, error }
    fields.student_ids = [...input.studentIds]
  }
  return { ok: true, value: fields }
}

function validateSession(
  state: AdminData,
  input: CreateSessionInput
): MutationResult<Pick<ClassSession, 'courseId' | 'date' | 'startsAt' | 'endsAt' | 'room'>> {
  const course = state.courses.find(
    (entry) => entry.id === input.courseId && entry.organizationId === state.organization.id
  )
  if (!course) return { ok: false, error: 'errors.sessionCourse' }
  if (!isValidDate(input.date)) return { ok: false, error: 'errors.sessionDate' }
  if (!isValidTime(input.startsAt)) return { ok: false, error: 'errors.sessionStart' }
  if (!isValidTime(input.endsAt)) return { ok: false, error: 'errors.sessionEnd' }
  if (input.endsAt <= input.startsAt) return { ok: false, error: 'errors.sessionOrder' }
  const room = cleanText(input.room)
  if (!room) return { ok: false, error: 'errors.sessionRoom' }
  return {
    ok: true,
    value: {
      courseId: course.id,
      date: input.date,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      room
    }
  }
}

function sessionSubmissionKey(organizationId: string, session: CreateSessionInput): string {
  const { courseId, date, startsAt, endsAt, room } = session
  return JSON.stringify([organizationId, courseId, date, startsAt, endsAt, cleanText(room)])
}

// Sin estado, 5xx, 408 o 429: la escritura puede haberse guardado aunque falte la confirmación.
function isUncertainWrite({ status }: ApiFailure): boolean {
  return status === undefined || status >= 500 || status === 408 || status === 429
}

// Pure preview: no state changes and no IDs reserved. The store calls it again on save.
export function previewRecurringSessions(
  state: AdminData,
  input: RecurringSessionInput
): MutationResult<RecurringSessionPreview> {
  const error = adminError(state)
  if (error) return { ok: false, error }
  if (!isValidDate(input.startDate) || !isValidDate(input.endDate))
    return { ok: false, error: 'errors.recurringDates' }
  if (input.endDate < input.startDate) return { ok: false, error: 'errors.recurringOrder' }
  if (
    !Array.isArray(input.weekdays) ||
    input.weekdays.length === 0 ||
    [...input.weekdays].some((day) => !Number.isInteger(day) || day < 0 || day > 6)
  )
    return { ok: false, error: 'errors.recurringWeekdays' }
  const validSession = validateSession(state, { ...input, date: input.startDate })
  if (!validSession.ok) return validSession

  const dayMilliseconds = 24 * 60 * 60 * 1000
  const start = new Date(`${input.startDate}T00:00:00Z`)
  const end = new Date(`${input.endDate}T00:00:00Z`)
  const rangeDays = (end.getTime() - start.getTime()) / dayMilliseconds
  const offsets = [...new Set(input.weekdays)].map((day) => (day - start.getUTCDay() + 7) % 7)
  const candidateCount = offsets.reduce(
    (total, offset) => total + (offset > rangeDays ? 0 : Math.floor((rangeDays - offset) / 7) + 1),
    0
  )
  if (candidateCount > 366)
    return {
      ok: false,
      error: 'errors.recurringTooMany'
    }
  if (candidateCount === 0) return { ok: false, error: 'errors.recurringNoDates' }

  const dates: string[] = []
  for (const offset of offsets) {
    for (let day = offset; day <= rangeDays; day += 7) {
      dates.push(new Date(start.getTime() + day * dayMilliseconds).toISOString().slice(0, 10))
    }
  }
  dates.sort()
  const existingDates = new Set(
    state.sessions
      .filter(
        (session) =>
          session.organizationId === state.organization.id &&
          session.courseId === input.courseId &&
          session.startsAt === input.startsAt &&
          session.endsAt === input.endsAt
      )
      .map((session) => session.date)
  )
  const newDates = dates.filter((date) => !existingDates.has(date))
  return {
    ok: true,
    value: { dates, newDates, candidateCount, skippedCount: candidateCount - newDates.length }
  }
}

export const useAdminStore = create<AdminStore>((set, get) => {
  let counters = { course: 0, session: 0 }
  function nextId(prefix: keyof typeof counters, entries: { id: string }[]): string {
    let number = counters[prefix] + 1
    while (entries.some((entry) => entry.id === `${prefix}-${number}`)) number += 1
    counters[prefix] = number
    return `${prefix}-${number}`
  }
  function failed(result: ApiFailure): MutationFailure {
    if (result.unauthenticated) loadFailed(result)
    else if (result.status === 403) {
      const { currentPersonId, organization } = get()
      if (currentPersonId !== null) suspendAccess(currentPersonId, organization.id)
    }
    return { ok: false, error: result.error }
  }

  let generation = 0
  const sessionRevisions = new Map<string, number>()
  const pendingRemovals = new Set<string>()
  const unconfirmedSessions = new Set<string>()
  let identityRequest: AbortController | undefined
  let suspendedAccess: { personId: string; organizationId: string; wasReady: boolean } | undefined
  const closedResult = {
    ok: false,
    error: 'errors.closed'
  } as const

  function loadFailed(result: ApiFailure): void {
    generation += 1
    sessionRevisions.clear()
    pendingRemovals.clear()
    unconfirmedSessions.clear()
    suspendedAccess = undefined
    set({
      ...emptyData(),
      invitationsInFlight: [],
      loadState: result.unauthenticated ? 'signed-out' : 'unavailable'
    })
  }

  function suspendAccess(personId: string, organizationId: string): void {
    // Un 403 durante otra comprobación no olvida que las fichas ya estaban cargadas.
    const wasReady = get().loadState === 'ready' || suspendedAccess?.wasReady === true
    suspendedAccess = { personId, organizationId, wasReady }
    generation += 1
    set({ currentPersonId: null, invitationsInFlight: [], loadState: 'checking-access' })
    void verifyAccess()
  }

  async function verifyAccess(): Promise<void> {
    const access = suspendedAccess
    if (access === undefined) return
    const started = generation
    identityRequest = new AbortController()
    const session = await api.readSessionPerson(identityRequest.signal)
    if (started !== generation) return
    identityRequest = undefined
    if (!session.ok) {
      if (session.unauthenticated) loadFailed(session)
      else set({ loadState: 'unavailable' })
      return
    }
    suspendedAccess = undefined
    if (
      !isActiveAdministrator(session.value) ||
      session.value.organization_id !== access.organizationId ||
      session.value.id !== access.personId
    ) {
      generation += 1
      sessionRevisions.clear()
      pendingRemovals.clear()
      unconfirmedSessions.clear()
      set({ ...emptyData(), invitationsInFlight: [], loadState: 'permission-lost' })
      return
    }
    set(
      access.wasReady
        ? { currentPersonId: access.personId, loadState: 'ready' }
        : { loadState: 'unavailable' }
    )
  }

  function replacePerson(person: Person): void {
    set({ people: get().people.map((entry) => (entry.id === person.id ? person : entry)) })
  }

  function updateInvitedPerson(previous: Person, saved: ApiPerson): MutationResult<Person> {
    const current = get().people.find(
      (entry) => entry.id === previous.id && entry.organizationId === previous.organizationId
    )
    if (!current) return { ok: false, error: 'errors.personMissing' }
    if (current !== previous) return { ok: true, value: current }
    const person = toPerson(saved)
    replacePerson(person)
    return { ok: true, value: person }
  }

  async function readInvitedPerson(
    previous: Person,
    started: number
  ): Promise<MutationResult<Person>> {
    const listed = await api.listPeople(previous.organizationId)
    if (started !== generation) return closedResult
    if (!listed.ok) return failed(listed)
    const saved = listed.value.find(
      (entry) => entry.id === previous.id && entry.organization_id === previous.organizationId
    )
    return saved
      ? updateInvitedPerson(previous, saved)
      : { ok: false, error: 'errors.personMissing' }
  }

  async function sendInvitationAgain(
    previous: Person,
    started: number
  ): Promise<MutationResult<Person>> {
    const retry = api.retryPersonInvitation
    const status = previous.invitationDeliveryStatus
    const canRenew = status === 'sent' && previous.invitationExpired === true
    if (!retry || (status !== 'failed' && status !== 'unsent' && !canRenew))
      return { ok: false, error: 'people.delivery.actionUnavailable' }

    const saved = await retry(previous.organizationId, previous.id)
    if (started !== generation) return closedResult
    if (
      saved.ok &&
      saved.value.id === previous.id &&
      saved.value.organization_id === previous.organizationId
    )
      return updateInvitedPerson(previous, saved.value)
    if (!saved.ok && saved.status !== 409 && !isUncertainWrite(saved)) return failed(saved)
    // La escritura pudo terminar aunque se perdiera la respuesta. Consulta antes de ofrecer otro envío.
    return readInvitedPerson(previous, started)
  }

  async function withPendingInvitation(
    id: string,
    operation: (previous: Person, started: number) => Promise<MutationResult<Person>>
  ): Promise<MutationResult<Person>> {
    const state = get()
    const error = adminError(state)
    if (error) return { ok: false, error }
    const previous = state.people.find(
      (entry) => entry.id === id && entry.organizationId === state.organization.id
    )
    if (!previous) return { ok: false, error: 'errors.personMissing' }
    if (previous.state !== 'invited' || state.invitationsInFlight.includes(id))
      return { ok: false, error: 'people.delivery.actionUnavailable' }

    const started = generation
    set({ invitationsInFlight: [...state.invitationsInFlight, id] })
    try {
      return await operation(previous, started)
    } finally {
      if (started === generation) {
        set({ invitationsInFlight: get().invitationsInFlight.filter((entry) => entry !== id) })
      }
    }
  }

  async function recoverNewInvitation(
    expected: ApiPersonFields & { role: 'teacher' | 'student' },
    organizationId: string,
    started: number,
    originalFailure: ApiFailure
  ): Promise<MutationResult<Person>> {
    const listed = await api.listPeople(organizationId)
    if (started !== generation) return closedResult
    if (!listed.ok) return failed(listed)
    const confirmed = listed.value.find(
      (entry) =>
        entry.organization_id === organizationId &&
        entry.invitation_status === 'pending' &&
        entry.invitation_delivery_status !== undefined &&
        entry.email === expected.email &&
        entry.identification_document === expected.identification_document &&
        entry.first_name === expected.first_name &&
        entry.last_name === expected.last_name &&
        entry.roles.length === 1 &&
        entry.roles.includes(expected.role)
    )
    if (!confirmed) return failed(originalFailure)
    const people = get().people
    const current = people.find((entry) => entry.id === confirmed.id)
    if (current) return { ok: true, value: current }
    const person = toPerson(confirmed)
    set({ people: [...people, person] })
    return { ok: true, value: person }
  }

  function saveCourse(course: Course): Course {
    const { courses } = get()
    const current = courses.find((entry) => entry.id === course.id)
    if (current && current.version > course.version) return current
    if (current && current.version < course.version) advanceSessionRevision(course.id)
    set({ courses: saveById(courses, course) })
    return course
  }

  function sessionRevision(courseId: string): number {
    return sessionRevisions.get(courseId) ?? 0
  }

  function advanceSessionRevision(courseId: string): void {
    sessionRevisions.set(courseId, sessionRevision(courseId) + 1)
  }

  function hasCourse(organizationId: string, courseId: string): boolean {
    return get().courses.some(
      (course) => course.id === courseId && course.organizationId === organizationId
    )
  }

  function saveSession(session: ClassSession): ClassSession {
    if (!hasCourse(session.organizationId, session.courseId)) return session
    const current = get().sessions.find((entry) => entry.id === session.id)
    if (current && current.version >= session.version) return current
    advanceSessionRevision(session.courseId)
    set({ sessions: saveById(get().sessions, session) })
    return session
  }

  function removeCourse(course: Course): null {
    advanceSessionRevision(course.id)
    const { courses, sessions } = get()
    set({
      courses: courses.filter((entry) => entry.id !== course.id),
      sessions: sessions.filter(
        (session) =>
          session.courseId !== course.id || session.organizationId !== course.organizationId
      )
    })
    return null
  }

  async function reconcileCourseSessions(
    planning: AdminPlanningApi,
    course: Course,
    started: number
  ): Promise<MutationResult<null>> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { id, organizationId } = course
      if (!hasCourse(organizationId, id)) return { ok: false, error: 'errors.courseMissing' }
      const revision = sessionRevision(id)
      const result = await planning.listSessions(organizationId, id)
      if (started !== generation) return closedResult
      if (!result.ok && (result.unauthenticated || result.status === 403)) return failed(result)
      if (revision !== sessionRevision(id)) continue
      if (!result.ok) {
        if (result.status !== 404) return failed(result)
        removeCourse(course)
        return { ok: false, error: 'errors.courseMissing' }
      }
      if (!sessionsMatchCourse(result.value, course))
        return { ok: false, error: 'errors.connection' }
      set({
        sessions: [
          ...get().sessions.filter(
            (session) => session.courseId !== id || session.organizationId !== organizationId
          ),
          ...result.value.map(toSession)
        ]
      })
      return { ok: true, value: null }
    }
    return { ok: false, error: 'errors.connection' }
  }

  // Las personas se releen con el curso: la edición rechaza los ids que la caché no conoce.
  async function refreshAfterCourseConflict(
    planning: AdminPlanningApi,
    course: Course,
    started: number
  ): Promise<MutationFailure> {
    const conflict = { ok: false, error: 'errors.courseVersionConflict' } as const
    const { id, organizationId } = course
    const knownPeople = get().people
    const [latest, people] = await Promise.all([
      planning.getCourse(organizationId, id),
      api.listPeople(organizationId)
    ])
    if (started !== generation) return closedResult
    if (!latest.ok && (latest.unauthenticated || latest.status === 403)) return failed(latest)
    if (!people.ok && (people.unauthenticated || people.status === 403)) return failed(people)
    if (!latest.ok && latest.status === 404) {
      removeCourse(course)
      return { ok: false, error: 'errors.courseMissing' }
    }
    if (!latest.ok || !people.ok) return conflict
    set({ people: mergeReadPeople(knownPeople, get().people, people.value.map(toPerson)) })
    if (
      latest.value.id === id &&
      latest.value.organization_id === organizationId &&
      hasCourse(organizationId, id)
    ) {
      saveCourse(toCourse(latest.value))
    }
    return conflict
  }

  async function refreshAfterSessionConflict(
    planning: AdminPlanningApi,
    course: Course,
    conflict: MutationFailure,
    started: number
  ): Promise<MutationFailure> {
    // Un lote pendiente tiene que contrastar su respuesta con el calendario.
    advanceSessionRevision(course.id)
    const listed = await reconcileCourseSessions(planning, course, started)
    const accessChanged = started !== generation
    if (!listed.ok && (accessChanged || !hasCourse(course.organizationId, course.id))) return listed
    return conflict
  }

  async function createPlanningSession(
    planning: AdminPlanningApi,
    organizationId: string,
    input: CreateSessionInput
  ): Promise<MutationResult<ClassSession>> {
    const started = generation
    const key = sessionSubmissionKey(organizationId, input)
    const isRetry = unconfirmedSessions.has(key)
    // Se anota antes de enviar: salir o perder el permiso lo descarta junto con la caché.
    unconfirmedSessions.add(key)
    const saved = await planning.createSession(
      organizationId,
      input.courseId,
      toApiSessionFields(input)
    )
    const mayBeOwnSession = isRetry && !saved.ok && saved.status === 409
    // Un 403 no dice si el envío anterior se guardó: sigue pendiente.
    if (saved.ok || (!mayBeOwnSession && !isUncertainWrite(saved) && saved.status !== 403))
      unconfirmedSessions.delete(key)
    if (started !== generation) return closedResult
    if (saved.ok) return { ok: true, value: saveSession(toSession(saved.value)) }
    if (!mayBeOwnSession) return failed(saved)

    const course = get().courses.find(
      (entry) => entry.id === input.courseId && entry.organizationId === organizationId
    )
    if (!course) return { ok: false, error: 'errors.courseMissing' }
    const listed = await reconcileCourseSessions(planning, course, started)
    if (!listed.ok) return listed
    unconfirmedSessions.delete(key)
    const recovered = get().sessions.find(
      (session) =>
        session.organizationId === organizationId &&
        sessionSubmissionKey(organizationId, session) === key
    )
    return recovered ? { ok: true, value: recovered } : { ok: false, error: saved.error }
  }

  async function confirmRemoval<T>(
    key: string,
    remove: () => Promise<ApiResult<null>>,
    read: () => Promise<ApiResult<T>>,
    absent: (value: T) => boolean,
    apply: (notFound: boolean) => null
  ): Promise<MutationResult<null>> {
    const started = generation
    if (!pendingRemovals.has(key)) {
      const result = await remove()
      if (started !== generation) return closedResult
      if (result.ok) {
        pendingRemovals.delete(key)
        return { ok: true, value: apply(false) }
      }
      if (
        result.unauthenticated ||
        (result.status !== undefined &&
          result.status < 500 &&
          ![404, 408, 429].includes(result.status))
      ) {
        return failed(result)
      }
      pendingRemovals.add(key)
      if (result.status !== 404) return { ok: false, error: 'errors.deletionPending' }
    }

    const result = await read()
    if (started !== generation) return closedResult
    if (!result.ok && result.status !== 404) {
      const failure = failed(result)
      return result.unauthenticated || result.status === 403
        ? failure
        : { ok: false, error: 'errors.deletionPending' }
    }
    pendingRemovals.delete(key)
    if (result.ok && !absent(result.value))
      return { ok: false, error: 'errors.deletionUnconfirmed' }
    return { ok: true, value: apply(!result.ok) }
  }

  return {
    ...emptyData(),
    loadState: 'idle',
    invitationsInFlight: [],
    load: async () => {
      const { loadState } = get()
      if (loadState !== 'idle' && loadState !== 'unavailable') return
      if (suspendedAccess !== undefined) {
        set({ loadState: 'checking-access' })
        return verifyAccess()
      }
      generation += 1
      const started = generation
      set({ loadState: 'loading' })
      identityRequest = new AbortController()
      const session = await api.readSessionPerson(identityRequest.signal)
      if (started !== generation) return
      identityRequest = undefined
      if (!session.ok) return loadFailed(session)
      const person = session.value
      if (!isActiveAdministrator(person)) {
        const loadState = api.accessGrantedAtSignIn ? 'permission-lost' : 'without-organization'
        set({ ...emptyData(), loadState })
        return
      }
      const { id: personId, organization_id: organizationId } = person
      const planning = api.planning
      async function readDirectory<T>(request: Promise<ApiResult<T>>): Promise<ApiResult<T>> {
        const result = await request
        if (started === generation && !result.ok) {
          if (result.status === 403) suspendAccess(personId, organizationId)
          else if (result.unauthenticated) loadFailed(result)
        }
        return result
      }
      const [organization, people, courses] = await Promise.all([
        readDirectory(api.getOrganization(organizationId)),
        readDirectory(api.listPeople(organizationId)),
        planning
          ? readDirectory(planning.listCourses(organizationId))
          : { ok: true as const, value: [] }
      ])
      if (started !== generation) return
      if (!organization.ok) return loadFailed(organization)
      if (!people.ok) return loadFailed(people)
      if (!courses.ok) return loadFailed(courses)

      let activeCourses: ApiCourse[] = courses.value
      const sessions: ClassSession[] = []
      if (planning) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const lists = await Promise.all(
            activeCourses.map(async (course) => ({
              course,
              result: await readDirectory(planning.listSessions(organizationId, course.id))
            }))
          )
          if (started !== generation) return
          const failures = lists.flatMap(({ result }) => (result.ok ? [] : [result]))
          const failure =
            failures.find((result) => result.unauthenticated) ??
            failures.find((result) => result.status !== 404)
          if (failure) return loadFailed(failure)
          if (attempt === 0 && failures.length > 0) {
            const refreshed = await readDirectory(planning.listCourses(organizationId))
            if (started !== generation) return
            if (!refreshed.ok) return loadFailed(refreshed)
            activeCourses = refreshed.value
            continue
          }
          activeCourses = []
          for (const { course, result } of lists) {
            if (!result.ok) continue
            activeCourses.push(course)
            sessions.push(...result.value.map(toSession))
          }
          break
        }
      }

      counters = { course: 0, session: 0 }
      set({
        organization: toOrganization(organization.value),
        people: people.value.map(toPerson),
        courses: activeCourses.map(toCourse),
        sessions,
        currentPersonId: person.id,
        loadState: 'ready'
      })
    },
    // Oculta las fichas sin avanzar la generación: las escrituras pendientes todavía se aplican.
    recheckAccess: async () => {
      const { loadState, currentPersonId, organization } = get()
      if (loadState === 'unavailable' && suspendedAccess?.wasReady) return get().load()
      if (loadState !== 'ready' || currentPersonId === null) return
      suspendedAccess = {
        personId: currentPersonId,
        organizationId: organization.id,
        wasReady: true
      }
      set({ loadState: 'checking-access' })
      return verifyAccess()
    },
    clear: () => {
      generation += 1
      sessionRevisions.clear()
      pendingRemovals.clear()
      unconfirmedSessions.clear()
      identityRequest?.abort()
      identityRequest = undefined
      suspendedAccess = undefined
      counters = { course: 0, session: 0 }
      set({ ...emptyData(), invitationsInFlight: [], loadState: 'idle' })
    },
    invitePerson: async (input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      if (!isRole(input.role)) return { ok: false, error: 'errors.role' }
      const result = validatePerson(state, input)
      if (!result.ok) return result
      const started = generation
      const fields = { ...toApiFields(result.value), role: input.role }
      const saved = await api.invitePerson(state.organization.id, fields)
      if (started !== generation) return closedResult
      if (!saved.ok) {
        if (api.retryPersonInvitation && isUncertainWrite(saved)) {
          return recoverNewInvitation(fields, state.organization.id, started, saved)
        }
        return failed(saved)
      }
      const person = toPerson(saved.value)
      set({ people: saveById(get().people, person) })
      return { ok: true, value: person }
    },
    retryPersonInvitation: (id) => withPendingInvitation(id, sendInvitationAgain),
    refreshPersonInvitation: (id) => withPendingInvitation(id, readInvitedPerson),
    updatePerson: async (id, input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const existing = state.people.find(
        (person) => person.id === id && person.organizationId === state.organization.id
      )
      if (!existing)
        return {
          ok: false,
          error: 'errors.personMissing'
        }
      if (existing.roles.includes('admin'))
        return {
          ok: false,
          error: 'errors.adminOwnData'
        }
      if (!isRole(input.role)) return { ok: false, error: 'errors.role' }
      if (input.role === 'teacher' && !existing.roles.includes('teacher'))
        return {
          ok: false,
          error: 'errors.studentToTeacher'
        }
      const result = validatePerson(state, input, id)
      if (!result.ok) return result
      if (
        input.role !== 'teacher' &&
        state.courses.some((course) => courseTeacherIds(course).includes(id))
      )
        return {
          ok: false,
          error: 'errors.reassignBeforeRole'
        }
      if (
        input.role !== 'student' &&
        state.courses.some((course) => course.studentIds.includes(id))
      )
        return {
          ok: false,
          error: 'errors.unenrollBeforeRole'
        }
      const started = generation
      const saved = await api.patchPerson(id, {
        ...toApiFields(result.value),
        roles: [input.role]
      })
      if (started !== generation) return closedResult
      if (!saved.ok) return failed(saved)
      const person = toPerson(saved.value)
      replacePerson(person)
      return { ok: true, value: person }
    },
    updateAdmin: async (input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const id = state.currentPersonId
      const existing = state.people.find((person) => person.id === id)
      if (!existing)
        return {
          ok: false,
          error: 'errors.personMissing'
        }
      if (typeof input.teaches !== 'boolean') return { ok: false, error: 'errors.teaches' }
      const result = validatePerson(state, input, existing.id)
      if (!result.ok) return result
      if (result.value.email !== existing.email) return { ok: false, error: 'errors.ownEmail' }
      if (
        !input.teaches &&
        state.courses.some((course) => courseTeacherIds(course).includes(existing.id))
      )
        return {
          ok: false,
          error: 'errors.reassignOwnCourses'
        }
      const started = generation
      const saved = await api.patchPerson(existing.id, {
        ...toApiFields(result.value),
        roles: input.teaches ? ['organization_admin', 'teacher'] : ['organization_admin']
      })
      if (started !== generation) return closedResult
      if (!saved.ok) return failed(saved)
      const person = toPerson(saved.value)
      replacePerson(person)
      return { ok: true, value: person }
    },
    deletePerson: async (id) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const person = state.people.find(
        (entry) => entry.id === id && entry.organizationId === state.organization.id
      )
      if (!person) return { ok: false, error: 'errors.personMissing' }
      if (id === state.currentPersonId) return { ok: false, error: 'errors.deleteOwnAdmin' }
      if (state.courses.some((course) => courseTeacherIds(course).includes(id)))
        return { ok: false, error: 'errors.reassignBeforeDelete' }
      if (
        state.courses.some(
          (course) =>
            course.organizationId !== state.organization.id && course.studentIds.includes(id)
        )
      )
        return { ok: false, error: 'errors.enrollmentsElsewhere' }
      const started = generation
      const deleted = await api.deletePerson(id)
      if (started !== generation) return closedResult
      if (!deleted.ok) return failed(deleted)
      const planning = api.planning
      const affected = new Set(
        get()
          .courses.filter(
            (course) =>
              course.organizationId === state.organization.id && course.studentIds.includes(id)
          )
          .map((course) => course.id)
      )
      const refreshed = new Map<string, Course>()
      if (planning && affected.size > 0) {
        const courses = await planning.listCourses(state.organization.id)
        if (started !== generation) return closedResult
        if (!courses.ok && (courses.unauthenticated || courses.status === 403))
          return failed(courses)
        if (courses.ok) {
          for (const course of courses.value) {
            if (affected.has(course.id)) refreshed.set(course.id, toCourse(course))
          }
        }
      }
      const { people, courses } = get()
      set({
        people: people.filter((entry) => entry.id !== id),
        courses: courses.map((course) => {
          const updated = refreshed.get(course.id)
          if (updated && updated.version >= course.version) return updated
          if (course.organizationId !== state.organization.id || !course.studentIds.includes(id))
            return course
          return {
            ...course,
            studentIds: course.studentIds.filter((studentId) => studentId !== id),
            // Si la lectura HTTP falla, conserva la precondición antigua hasta la siguiente carga.
            version: planning ? course.version : course.version + 1
          }
        })
      })
      return { ok: true, value: null }
    },
    createCourse: async (input, attempt) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const planning = api.planning
      // El servidor puede reconocer el alta aunque las asignaciones hayan cambiado.
      const result =
        planning && attempt?.retry
          ? { ok: true as const, value: { ...input, name: input.name.trim() } }
          : validateCourse(state, input)
      if (!result.ok) return result
      const organizationId = state.organization.id
      if (planning) {
        const started = generation
        const confirmed = await planning.createCourse(
          organizationId,
          toApiCourseFields(result.value),
          attempt?.key
        )
        if (started !== generation) return closedResult
        if (confirmed.ok) {
          if (confirmsCourseCreation(confirmed.value, organizationId)) {
            return { ok: true, value: saveCourse(toCourse(confirmed.value)) }
          }
          return { ok: false, error: 'errors.connection', confirmationPending: !!attempt }
        }
        const failure = failed(confirmed)
        // El SDK consulta el recibo antes de validar las asignaciones del alta.
        if (confirmed.status === 400 && confirmed.code === 'VALIDATION') {
          return { ...failure, validationRejected: true }
        }
        if (
          attempt &&
          !confirmed.unauthenticated &&
          (confirmed.status === undefined ||
            confirmed.status >= 500 ||
            [400, 408, 429].includes(confirmed.status))
        ) {
          return { ...failure, confirmationPending: true }
        }
        return failure
      }
      const course = saveCourse({
        id: nextId('course', state.courses),
        organizationId,
        version: 1,
        ...result.value
      })
      return { ok: true, value: course }
    },
    updateCourse: async (id, input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const existing = state.courses.find(
        (course) => course.id === id && course.organizationId === state.organization.id
      )
      if (!existing) return { ok: false, error: 'errors.courseMissing' }
      const result = validateCourseEdit(state, input)
      if (!result.ok) return result
      const fields = result.value
      if (Object.keys(fields).length === 1) return { ok: true, value: existing }
      const openingName =
        input.openingName ?? (existing.version === input.version ? existing.name : undefined)
      const renameOnly =
        fields.name !== undefined &&
        fields.teacher_id === undefined &&
        fields.student_ids === undefined
      const planning = api.planning
      if (planning) {
        const started = generation
        let confirmed = await planning.patchCourse(existing.organizationId, id, fields)
        if (started !== generation) return closedResult
        if (!confirmed.ok && confirmed.status === 409 && renameOnly && openingName !== undefined) {
          const latest = await planning.getCourse(existing.organizationId, id)
          if (started !== generation) return closedResult
          if (!latest.ok) {
            if (latest.unauthenticated || latest.status === 403) return failed(latest)
            return refreshAfterCourseConflict(planning, existing, started)
          }
          if (
            latest.value.id === id &&
            latest.value.organization_id === existing.organizationId &&
            latest.value.version > input.version &&
            latest.value.name === openingName
          ) {
            confirmed = await planning.patchCourse(existing.organizationId, id, {
              ...fields,
              version: latest.value.version
            })
          }
        }
        if (started !== generation) return closedResult
        if (!confirmed.ok) {
          if (confirmed.status === 409) {
            return refreshAfterCourseConflict(planning, existing, started)
          }
          return failed(confirmed)
        }
        const saved = toCourse(confirmed.value)
        const exists = get().courses.some((course) => course.id === saved.id)
        return { ok: true, value: exists ? saveCourse(saved) : saved }
      }
      if (existing.version !== input.version && !(renameOnly && existing.name === openingName))
        return { ok: false, error: 'errors.courseVersionConflict' }
      const course = saveCourse({
        ...existing,
        name: fields.name ?? existing.name,
        ...(fields.teacher_id !== undefined
          ? { teacherId: fields.teacher_id, teacherIds: fields.teacher_ids }
          : {}),
        studentIds: fields.student_ids ?? existing.studentIds,
        version: existing.version + 1
      })
      return { ok: true, value: course }
    },
    deleteCourse: async (id) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const course = state.courses.find(
        (entry) => entry.id === id && entry.organizationId === state.organization.id
      )
      if (!course) return { ok: false, error: 'errors.courseMissing' }
      if (
        state.sessions.some(
          (session) => session.courseId === id && session.organizationId !== state.organization.id
        )
      )
        return { ok: false, error: 'errors.sessionsElsewhere' }
      const planning = api.planning
      if (planning) {
        return confirmRemoval(
          `course:${id}`,
          () => planning.deleteCourse(course.organizationId, id),
          () => planning.getCourse(course.organizationId, id),
          () => false,
          () => removeCourse(course)
        )
      }
      return { ok: true, value: removeCourse(course) }
    },
    createSession: async (input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const result = validateSession(state, input)
      if (!result.ok) return result
      const organizationId = state.organization.id
      const planning = api.planning
      if (planning) return createPlanningSession(planning, organizationId, result.value)
      const session = saveSession({
        id: nextId('session', state.sessions),
        organizationId,
        ...result.value,
        version: 1,
        state: 'scheduled'
      })
      return { ok: true, value: session }
    },
    createRecurringSessions: async (input) => {
      const state = get()
      const preview = previewRecurringSessions(state, input)
      if (!preview.ok) return preview
      const { dates, newDates, candidateCount, skippedCount } = preview.value
      const planning = api.planning
      if (planning) {
        const started = generation
        const organizationId = state.organization.id
        const courseId = input.courseId
        const revision = sessionRevision(courseId)
        const saved = await planning.createSessionBatch(organizationId, courseId, {
          dates,
          starts_at: input.startsAt,
          ends_at: input.endsAt,
          room: cleanText(input.room)
        })
        if (started !== generation) return closedResult
        if (!saved.ok) return failed(saved)
        const course = get().courses.find(
          (entry) => entry.id === courseId && entry.organizationId === organizationId
        )
        if (!course) return { ok: false, error: 'errors.courseMissing' }
        if (!sessionsMatchCourse(saved.value.sessions, course))
          return { ok: false, error: 'errors.connection' }
        const sessions = saved.value.sessions.map(toSession)
        // Si el curso cambió mientras tanto, la respuesta puede traer sesiones ya borradas.
        const isOutdated = revision !== sessionRevision(courseId)
        advanceSessionRevision(courseId)
        if (!isOutdated && sessions.length > 0) {
          const known = new Map(get().sessions.map((session) => [session.id, session]))
          for (const session of sessions) {
            const current = known.get(session.id)
            if (!current || current.version < session.version) known.set(session.id, session)
          }
          set({ sessions: [...known.values()] })
        }
        if (isOutdated || saved.value.skipped_count > 0) {
          const reconciled = await reconcileCourseSessions(planning, course, started)
          if (!reconciled.ok) return reconciled
        }
        return {
          ok: true,
          value: {
            sessions,
            candidateCount: saved.value.candidate_count,
            skippedCount: saved.value.skipped_count
          }
        }
      }
      // Validate the complete batch before allocating IDs or writing anything.
      const validated: CreateSessionInput[] = []
      for (const date of newDates) {
        const result = validateSession(state, { ...input, date })
        if (!result.ok) return result
        validated.push(result.value)
      }
      const sessions: ClassSession[] = validated.map((value) => ({
        id: nextId('session', state.sessions),
        organizationId: state.organization.id,
        ...value,
        version: 1,
        state: 'scheduled'
      }))
      if (sessions.length > 0) set({ sessions: [...state.sessions, ...sessions] })
      return { ok: true, value: { sessions, candidateCount, skippedCount } }
    },
    updateSession: async (id, input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const existing = state.sessions.find(
        (session) => session.id === id && session.organizationId === state.organization.id
      )
      if (!existing) return { ok: false, error: 'errors.sessionMissing' }
      if (input.courseId !== existing.courseId)
        return { ok: false, error: 'errors.sessionKeepsCourse' }
      const planning = api.planning
      if (!planning && existing.version !== input.version)
        return { ok: false, error: 'errors.sessionVersionConflict' }
      const result = validateSession(state, input)
      if (!result.ok) return result
      function applyEdit(saved: ClassSession): ClassSession {
        const { sessions } = get()
        const current = sessions.find((session) => session.id === id)
        if (!current) return saved
        if (
          saved.id !== id ||
          saved.organizationId !== current.organizationId ||
          saved.courseId !== current.courseId ||
          saved.version <= current.version
        ) {
          return current
        }
        return saveSession(saved)
      }
      if (planning) {
        const course = state.courses.find(
          (entry) =>
            entry.id === existing.courseId && entry.organizationId === existing.organizationId
        )
        if (!course) return { ok: false, error: 'errors.courseMissing' }
        const started = generation
        const confirmed = await planning.patchSession(
          existing.organizationId,
          existing.courseId,
          id,
          { ...toApiSessionFields(result.value), version: input.version }
        )
        if (started !== generation) return closedResult
        if (confirmed.ok) return { ok: true, value: applyEdit(toSession(confirmed.value)) }
        const failure = failed(confirmed)
        if (confirmed.status !== 409) return failure
        return refreshAfterSessionConflict(planning, course, failure, started)
      }
      const session = applyEdit({ ...existing, ...result.value, version: existing.version + 1 })
      return { ok: true, value: session }
    },
    deleteSession: async (id) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const session = state.sessions.find(
        (entry) => entry.id === id && entry.organizationId === state.organization.id
      )
      if (!session) return { ok: false, error: 'errors.sessionMissing' }
      const course = state.courses.find(
        (entry) => entry.id === session.courseId && entry.organizationId === session.organizationId
      )
      if (!course) return { ok: false, error: 'errors.sessionCourse' }
      const removeSession = (): null => {
        advanceSessionRevision(course.id)
        set({ sessions: get().sessions.filter((entry) => entry.id !== id) })
        return null
      }
      const planning = api.planning
      if (planning) {
        return confirmRemoval(
          `session:${id}`,
          () => planning.deleteSession(session.organizationId, session.courseId, id),
          async () => {
            const revision = sessionRevision(course.id)
            const result = await planning.listSessions(session.organizationId, session.courseId)
            if (
              result.ok &&
              (revision !== sessionRevision(course.id) ||
                !sessionsMatchCourse(result.value, course))
            )
              return connectionFailure
            return result
          },
          (sessions) => !sessions.some((entry) => entry.id === id),
          (courseMissing) => (courseMissing ? removeCourse(course) : removeSession())
        )
      }
      return { ok: true, value: removeSession() }
    }
  }
})
