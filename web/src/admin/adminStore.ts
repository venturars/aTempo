import { create } from 'zustand'
import {
  connectionFailure,
  httpAdminApi,
  type AdminApi,
  type ApiOrganization,
  type ApiPerson,
  type ApiPersonFields,
  type ApiResult,
  type ApiScheduledSession
} from './adminApi'
import type { AdminError } from './adminText'
import {
  loadScheduling,
  toCourse,
  toCourseFields,
  toScheduledSession,
  toSessionFields
} from './adminScheduling'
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
}

export type Course = {
  id: string
  organizationId: string
  name: string
  teacherId: string
  teacherIds?: string[]
  studentIds: string[]
  details?: CourseDetails
}

export function isCourseTeacher(course: Course, personId: string | null): boolean {
  return (
    personId !== null && (course.teacherIds?.includes(personId) ?? course.teacherId === personId)
  )
}

export type CourseDetails = {
  acronym: string
  startAt: string
  endAt: string
  contractAddress: string
}

export type ClassSession = {
  id: string
  organizationId: string
  courseId: string
  date: string
  startsAt: string
  endsAt: string
  room: string
  state: 'scheduled'
}

export type MutationResult<T> = { ok: true; value: T } | { ok: false; error: AdminError }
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
  studentIds: string[]
  details?: CourseDetails
}
export type CreateSessionInput = {
  courseId: string
  date: string
  startsAt: string
  endsAt: string
  room: string
}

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
  'idle' | 'loading' | 'ready' | 'without-organization' | 'unavailable' | 'signed-out'

export type AdminStore = AdminData & {
  loadState: LoadState
  usesSchedulingApi: boolean
  load: () => Promise<void>
  clear: () => void
  invitePerson: (input: InvitePersonInput) => Promise<MutationResult<Person>>
  createCourse: (input: CreateCourseInput) => Promise<MutationResult<Course>>
  createSession: (input: CreateSessionInput) => Promise<MutationResult<ClassSession>>
  createRecurringSessions: (
    input: RecurringSessionInput
  ) => Promise<MutationResult<RecurringSessionResult>>
  updatePerson: (id: string, input: InvitePersonInput) => Promise<MutationResult<Person>>
  updateAdmin: (input: UpdateAdminInput) => Promise<MutationResult<Person>>
  deletePerson: (id: string) => Promise<MutationResult<null>>
  updateCourse: (id: string, input: CreateCourseInput) => Promise<MutationResult<Course>>
  deleteCourse: (id: string) => Promise<MutationResult<null>>
  updateSession: (id: string, input: CreateSessionInput) => Promise<MutationResult<ClassSession>>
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
  api = next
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
    state: person.invitation_status === 'pending' ? 'invited' : 'active'
  }
}

function toOrganization(organization: ApiOrganization): AdminData['organization'] {
  return { id: organization.id, name: organization.name, taxId: organization.tax_id }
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

function validateCourse(
  state: AdminData,
  input: CreateCourseInput,
  allowUnassigned = false
): MutationResult<Pick<Course, 'name' | 'teacherId' | 'studentIds'>> {
  const name = cleanText(input.name)
  if (!name) return { ok: false, error: 'errors.courseName' }
  const teacher = state.people.find(
    (person) => person.id === input.teacherId && person.organizationId === state.organization.id
  )
  if (
    (!allowUnassigned || input.teacherId !== '') &&
    (!teacher || !teacher.roles.includes('teacher') || teacher.roles.includes('student'))
  )
    return { ok: false, error: 'errors.courseTeacher' }
  if (!Array.isArray(input.studentIds)) return { ok: false, error: 'errors.courseStudents' }
  if (new Set(input.studentIds).size !== input.studentIds.length)
    return { ok: false, error: 'errors.repeatedStudents' }
  for (const studentId of input.studentIds) {
    const student = state.people.find(
      (person) => person.id === studentId && person.organizationId === state.organization.id
    )
    if (
      !student ||
      !student.roles.includes('student') ||
      student.roles.includes('teacher') ||
      student.roles.includes('admin')
    )
      return { ok: false, error: 'errors.organizationStudents' }
  }
  return {
    ok: true,
    value: { name, teacherId: teacher?.id ?? '', studentIds: [...input.studentIds] }
  }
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
  function failed<T>(result: ApiFailure): MutationResult<T> {
    if (result.unauthenticated) signOut()
    return { ok: false, error: result.error }
  }

  let generation = 0
  const closedResult = {
    ok: false,
    error: 'errors.closed'
  } as const

  function signOut(): void {
    generation += 1
    set({ ...emptyData(), loadState: 'signed-out', usesSchedulingApi: false })
  }

  async function commit<T, R>(
    send: () => Promise<ApiResult<T>>,
    apply: (value: T) => R
  ): Promise<MutationResult<R>> {
    const started = generation
    const result = await send()
    if (started !== generation) return closedResult
    if (!result.ok) return failed(result)
    return { ok: true, value: apply(result.value) }
  }

  function loadFailed(result: ApiFailure): void {
    if (result.unauthenticated) signOut()
    else if (result.error === 'errors.signInAsAdmin')
      set({ ...emptyData(), loadState: 'without-organization' })
    else set({ ...emptyData(), loadState: 'unavailable' })
  }

  function replacePerson(person: Person): void {
    set({ people: get().people.map((entry) => (entry.id === person.id ? person : entry)) })
  }

  return {
    ...emptyData(),
    loadState: 'idle',
    usesSchedulingApi: false,
    load: async () => {
      const { loadState } = get()
      if (loadState !== 'idle' && loadState !== 'unavailable') return
      generation += 1
      const started = generation
      const client = api
      set({ loadState: 'loading' })
      const session = await client.readSessionPerson()
      if (started !== generation) return
      if (!session.ok) return loadFailed(session)
      const person = session.value
      if (
        person === null ||
        person.invitation_status !== 'active' ||
        !person.roles.includes('organization_admin')
      ) {
        set({ ...emptyData(), loadState: 'without-organization' })
        return
      }
      const [organization, people, schedule] = await Promise.all([
        client.getOrganization(person.organization_id),
        client.listPeople(person.organization_id),
        client.scheduling ? loadScheduling(client.scheduling, person.organization_id) : undefined
      ])
      if (started !== generation) return
      for (const result of [organization, people, schedule]) {
        if (result && !result.ok && result.unauthenticated) return loadFailed(result)
      }
      if (!organization.ok) return loadFailed(organization)
      if (!people.ok) return loadFailed(people)
      if (schedule && !schedule.ok) return loadFailed(schedule)
      if (
        organization.value.id !== person.organization_id ||
        !Array.isArray(people.value) ||
        people.value.some((entry) => entry.organization_id !== person.organization_id)
      ) {
        return loadFailed(connectionFailure)
      }
      if (
        !people.value.some(
          (entry) =>
            entry.id === person.id &&
            entry.invitation_status === 'active' &&
            entry.roles.includes('organization_admin')
        )
      ) {
        set({ ...emptyData(), loadState: 'without-organization' })
        return
      }
      counters = { course: 0, session: 0 }
      set({
        ...emptyData(),
        ...schedule?.value,
        usesSchedulingApi: client.scheduling !== undefined,
        organization: toOrganization(organization.value),
        people: people.value.map(toPerson),
        currentPersonId: person.id,
        loadState: 'ready'
      })
    },
    clear: () => {
      generation += 1
      counters = { course: 0, session: 0 }
      set({ ...emptyData(), loadState: 'idle', usesSchedulingApi: false })
    },
    invitePerson: async (input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      if (!isRole(input.role)) return { ok: false, error: 'errors.role' }
      const result = validatePerson(state, input)
      if (!result.ok) return result
      const started = generation
      const saved = await api.invitePerson(state.organization.id, {
        ...toApiFields(result.value),
        role: input.role
      })
      if (started !== generation) return closedResult
      if (!saved.ok) return failed(saved)
      const person = toPerson(saved.value)
      set({ people: [...get().people, person] })
      return { ok: true, value: person }
    },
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
      if (input.role !== 'teacher' && state.courses.some((course) => isCourseTeacher(course, id)))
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
      if (!input.teaches && state.courses.some((course) => isCourseTeacher(course, existing.id)))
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
      if (state.courses.some((course) => isCourseTeacher(course, id)))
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
      const current = get()
      set({
        people: current.people.filter((entry) => entry.id !== id),
        courses: current.courses.map((course) =>
          course.organizationId === current.organization.id && course.studentIds.includes(id)
            ? { ...course, studentIds: course.studentIds.filter((studentId) => studentId !== id) }
            : course
        )
      })
      return { ok: true, value: null }
    },
    createCourse: async (input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const result = validateCourse(state, input, api.scheduling !== undefined)
      if (!result.ok) return result
      const scheduling = api.scheduling
      if (scheduling) {
        const body = toCourseFields({ ...input, ...result.value })
        if (!body.ok) return body
        return commit(
          () => scheduling.createCourse(state.organization.id, body.value),
          (saved) => {
            const teacherIds = result.value.teacherId ? [result.value.teacherId] : []
            const course = toCourse(saved, teacherIds, result.value.studentIds)
            set({ courses: [...get().courses.filter((entry) => entry.id !== course.id), course] })
            return course
          }
        )
      }
      const course: Course = {
        id: nextId('course', state.courses),
        organizationId: state.organization.id,
        ...result.value
      }
      set({ courses: [...state.courses, course] })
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
      const allowUnassigned =
        api.scheduling !== undefined && (existing.teacherIds?.length ?? 0) <= 1
      const result = validateCourse(state, input, allowUnassigned)
      if (!result.ok) return result
      const scheduling = api.scheduling
      if (scheduling) {
        const body = toCourseFields({ ...input, ...result.value })
        if (!body.ok) return body
        return commit(
          () => scheduling.patchCourse(state.organization.id, id, body.value),
          (saved) => {
            const teacherIds = result.value.teacherId ? [result.value.teacherId] : []
            const course = toCourse(saved, teacherIds, result.value.studentIds)
            set({ courses: get().courses.map((entry) => (entry.id === id ? course : entry)) })
            return course
          }
        )
      }
      const course: Course = { ...existing, ...result.value }
      set({ courses: state.courses.map((entry) => (entry.id === id ? course : entry)) })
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
      const removeCourse = (): null => {
        const current = get()
        set({
          courses: current.courses.filter((entry) => entry.id !== id),
          sessions: current.sessions.filter(
            (session) =>
              session.courseId !== id || session.organizationId !== current.organization.id
          )
        })
        return null
      }
      const scheduling = api.scheduling
      if (scheduling)
        return commit(() => scheduling.deleteCourse(state.organization.id, id), removeCourse)
      return { ok: true, value: removeCourse() }
    },
    createSession: async (input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const result = validateSession(state, input)
      if (!result.ok) return result
      const scheduling = api.scheduling
      if (scheduling) {
        return commit(
          () =>
            scheduling.createSession(state.organization.id, input.courseId, {
              ...toSessionFields(result.value),
              date: result.value.date
            }),
          (saved) => {
            const session = toScheduledSession(saved)
            set({
              sessions: [...get().sessions.filter((entry) => entry.id !== session.id), session]
            })
            return session
          }
        )
      }
      const session: ClassSession = {
        id: nextId('session', state.sessions),
        organizationId: state.organization.id,
        ...result.value,
        state: 'scheduled'
      }
      set({ sessions: [...state.sessions, session] })
      return { ok: true, value: session }
    },
    createRecurringSessions: async (input) => {
      const state = get()
      const preview = previewRecurringSessions(state, input)
      if (!preview.ok) return preview
      const { dates, newDates, candidateCount, skippedCount } = preview.value
      const scheduling = api.scheduling
      if (scheduling) {
        const valid = validateSession(state, { ...input, date: input.startDate })
        if (!valid.ok) return valid
        const started = generation
        return commit(
          async () => {
            const batch = await scheduling.createSessionBatch(
              state.organization.id,
              input.courseId,
              {
                ...toSessionFields(valid.value),
                dates
              }
            )
            if (!batch.ok) return batch
            let listed: ApiScheduledSession[] | undefined
            // A retry can skip dates saved by a previous request whose response was lost.
            if (batch.value.skipped_count > 0 && started === generation) {
              const current = await scheduling.listSessions(state.organization.id, input.courseId)
              if (!current.ok) return current
              listed = current.value
            }
            return { ok: true, value: { batch: batch.value, listed } }
          },
          ({ batch, listed }) => {
            const sessions = batch.sessions.map(toScheduledSession)
            if (listed) {
              set({
                sessions: [
                  ...get().sessions.filter((entry) => entry.courseId !== input.courseId),
                  ...listed.map(toScheduledSession)
                ]
              })
            } else if (sessions.length > 0) {
              const savedIds = new Set(sessions.map((session) => session.id))
              set({
                sessions: [
                  ...get().sessions.filter((entry) => !savedIds.has(entry.id)),
                  ...sessions
                ]
              })
            }
            return {
              sessions,
              candidateCount: batch.candidate_count,
              skippedCount: batch.skipped_count
            }
          }
        )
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
      const result = validateSession(state, input)
      if (!result.ok) return result
      const scheduling = api.scheduling
      if (scheduling) {
        return commit(
          () =>
            scheduling.patchSession(state.organization.id, input.courseId, id, {
              ...toSessionFields(result.value),
              date: result.value.date
            }),
          (saved) => {
            const session = toScheduledSession(saved)
            set({ sessions: get().sessions.map((entry) => (entry.id === id ? session : entry)) })
            return session
          }
        )
      }
      const session: ClassSession = { ...existing, ...result.value }
      set({ sessions: state.sessions.map((entry) => (entry.id === id ? session : entry)) })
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
      if (
        !state.courses.some(
          (course) =>
            course.id === session.courseId && course.organizationId === state.organization.id
        )
      )
        return { ok: false, error: 'errors.sessionCourse' }
      const removeSession = (): null => {
        set({ sessions: get().sessions.filter((entry) => entry.id !== id) })
        return null
      }
      const scheduling = api.scheduling
      if (scheduling)
        return commit(
          () => scheduling.deleteSession(state.organization.id, session.courseId, id),
          removeSession
        )
      return { ok: true, value: removeSession() }
    }
  }
})
