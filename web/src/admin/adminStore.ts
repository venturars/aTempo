import { create } from 'zustand'
import {
  httpAdminApi,
  type AdminApi,
  type ApiCourse,
  type ApiCourseFields,
  type ApiOrganization,
  type ApiPerson,
  type ApiPersonFields,
  type ApiResult,
  type ApiSession,
  type ApiSessionFields
} from './adminApi'
import type { AdminError } from './adminText'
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
  studentIds: string[]
}
type CourseCreationAttempt = { key: string; retry?: boolean }
type UpdateCourseInput = CreateCourseInput & { version: number }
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
  'idle' | 'loading' | 'ready' | 'without-organization' | 'unavailable' | 'signed-out'

export type AdminStore = AdminData & {
  loadState: LoadState
  load: () => Promise<void>
  clear: () => void
  invitePerson: (input: InvitePersonInput) => Promise<MutationResult<Person>>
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
    state: person.invitation_status === 'pending' ? 'invited' : 'active'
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
    studentIds: course.student_ids,
    version: course.version
  }
}

function confirmsCourseCreation(course: ApiCourse, organizationId: string): boolean {
  return (
    typeof course?.id === 'string' &&
    course.id !== '' &&
    course.organization_id === organizationId &&
    typeof course.name === 'string' &&
    typeof course.teacher_id === 'string' &&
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

function toApiCourseFields(course: CreateCourseInput): ApiCourseFields {
  return { name: course.name, teacher_id: course.teacherId, student_ids: course.studentIds }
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
): MutationResult<Pick<Course, 'name' | 'teacherId' | 'studentIds'>> {
  const name = cleanText(input.name)
  if (!name) return { ok: false, error: 'errors.courseName' }
  const teacher = state.people.find(
    (person) => person.id === input.teacherId && person.organizationId === state.organization.id
  )
  if (!teacher || !teacher.roles.includes('teacher') || teacher.roles.includes('student'))
    return { ok: false, error: 'errors.courseTeacher' }
  if (!Array.isArray(input.studentIds)) return { ok: false, error: 'errors.courseStudents' }
  if (new Set(input.studentIds).size !== input.studentIds.length)
    return { ok: false, error: 'errors.repeatedStudents' }
  for (const studentId of input.studentIds) {
    const student = state.people.find(
      (person) => person.id === studentId && isCourseStudent(person, state.organization.id)
    )
    if (!student) return { ok: false, error: 'errors.organizationStudents' }
  }
  return { ok: true, value: { name, teacherId: teacher.id, studentIds: [...input.studentIds] } }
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
  function failed(result: ApiFailure): MutationFailure {
    if (result.unauthenticated) loadFailed(result)
    return { ok: false, error: result.error }
  }

  let generation = 0
  let identityRequest: AbortController | undefined
  const closedResult = {
    ok: false,
    error: 'errors.closed'
  } as const

  function loadFailed(result: ApiFailure): void {
    generation += 1
    set({ ...emptyData(), loadState: result.unauthenticated ? 'signed-out' : 'unavailable' })
  }

  async function confirmPlanning<T, R>(
    request: () => Promise<ApiResult<T>>,
    apply: (confirmed: T) => R
  ): Promise<MutationResult<R>> {
    const started = generation
    const confirmed = await request()
    if (started !== generation) return closedResult
    if (!confirmed.ok) return failed(confirmed)
    return { ok: true, value: apply(confirmed.value) }
  }

  function replacePerson(person: Person): void {
    set({ people: get().people.map((entry) => (entry.id === person.id ? person : entry)) })
  }

  function saveCourse(course: Course): Course {
    const { courses } = get()
    const current = courses.find((entry) => entry.id === course.id)
    if (current && current.version > course.version) return current
    set({ courses: saveById(courses, course) })
    return course
  }

  function saveSession(session: ClassSession): ClassSession {
    set({ sessions: saveById(get().sessions, session) })
    return session
  }

  return {
    ...emptyData(),
    loadState: 'idle',
    load: async () => {
      const { loadState } = get()
      if (loadState !== 'idle' && loadState !== 'unavailable') return
      generation += 1
      const started = generation
      set({ loadState: 'loading' })
      identityRequest = new AbortController()
      const session = await api.readSessionPerson(identityRequest.signal)
      if (started !== generation) return
      identityRequest = undefined
      if (!session.ok) return loadFailed(session)
      const person = session.value
      if (person === null || !person.roles.includes('organization_admin')) {
        set({ ...emptyData(), loadState: 'without-organization' })
        return
      }
      const organizationId = person.organization_id
      const planning = api.planning
      const [organization, people, courses] = await Promise.all([
        api.getOrganization(organizationId),
        api.listPeople(organizationId),
        planning?.listCourses(organizationId) ?? { ok: true as const, value: [] }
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
              result: await planning.listSessions(organizationId, course.id)
            }))
          )
          if (started !== generation) return
          const failures = lists.flatMap(({ result }) => (result.ok ? [] : [result]))
          const failure =
            failures.find((result) => result.unauthenticated) ??
            failures.find((result) => result.status !== 404)
          if (failure) return loadFailed(failure)
          if (attempt === 0 && failures.length > 0) {
            const refreshed = await planning.listCourses(organizationId)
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
    clear: () => {
      generation += 1
      identityRequest?.abort()
      identityRequest = undefined
      counters = { course: 0, session: 0 }
      set({ ...emptyData(), loadState: 'idle' })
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
      if (input.role !== 'teacher' && state.courses.some((course) => course.teacherId === id))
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
      if (!input.teaches && state.courses.some((course) => course.teacherId === existing.id))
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
      if (state.courses.some((course) => course.teacherId === id))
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
        get().courses
          .filter(
            (course) => course.organizationId === state.organization.id && course.studentIds.includes(id)
          )
          .map((course) => course.id)
      )
      const refreshed = new Map<string, Course>()
      if (planning && affected.size > 0) {
        const courses = await planning.listCourses(state.organization.id)
        if (started !== generation) return closedResult
        if (!courses.ok && courses.unauthenticated) return failed(courses)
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
      const result = validateCourse(state, input)
      if (!result.ok) return result
      const planning = api.planning
      if (planning) {
        const started = generation
        const confirmed = await planning.patchCourse(existing.organizationId, id, {
          ...toApiCourseFields(result.value),
          version: input.version
        })
        if (started !== generation) return closedResult
        if (!confirmed.ok) {
          if (confirmed.status === 409) return { ok: false, error: 'errors.courseVersionConflict' }
          return failed(confirmed)
        }
        const saved = toCourse(confirmed.value)
        const exists = get().courses.some((course) => course.id === saved.id)
        return { ok: true, value: exists ? saveCourse(saved) : saved }
      }
      if (existing.version !== input.version)
        return { ok: false, error: 'errors.courseVersionConflict' }
      const course = saveCourse({ ...existing, ...result.value, version: existing.version + 1 })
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
      function removeCourse(): null {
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
      const planning = api.planning
      if (planning) {
        return confirmPlanning(() => planning.deleteCourse(course.organizationId, id), removeCourse)
      }
      return { ok: true, value: removeCourse() }
    },
    createSession: async (input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const result = validateSession(state, input)
      if (!result.ok) return result
      const organizationId = state.organization.id
      const planning = api.planning
      if (planning) {
        return confirmPlanning(
          () =>
            planning.createSession(
              organizationId,
              result.value.courseId,
              toApiSessionFields(result.value)
            ),
          (saved) => saveSession(toSession(saved))
        )
      }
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
        return confirmPlanning(
          () =>
            planning.createSessionBatch(state.organization.id, input.courseId, {
              dates,
              starts_at: input.startsAt,
              ends_at: input.endsAt,
              room: cleanText(input.room)
            }),
          (saved) => {
            const sessions = saved.sessions.map(toSession)
            if (sessions.length > 0) set({ sessions: [...get().sessions, ...sessions] })
            return {
              sessions,
              candidateCount: saved.candidate_count,
              skippedCount: saved.skipped_count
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
        set({ sessions: sessions.map((session) => (session === current ? saved : session)) })
        return saved
      }
      if (planning) {
        return confirmPlanning(
          () =>
            planning.patchSession(existing.organizationId, existing.courseId, id, {
              ...toApiSessionFields(result.value),
              version: input.version
            }),
          (saved) => applyEdit(toSession(saved))
        )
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
      if (
        !state.courses.some(
          (course) =>
            course.id === session.courseId && course.organizationId === state.organization.id
        )
      )
        return { ok: false, error: 'errors.sessionCourse' }
      function removeSession(): null {
        set({ sessions: get().sessions.filter((entry) => entry.id !== id) })
        return null
      }
      const planning = api.planning
      if (planning) {
        return confirmPlanning(
          () => planning.deleteSession(session.organizationId, session.courseId, id),
          removeSession
        )
      }
      return { ok: true, value: removeSession() }
    }
  }
})
