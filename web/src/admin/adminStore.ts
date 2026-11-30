import { create } from 'zustand'
import {
  httpAdminApi,
  type AdminApi,
  type ApiOrganization,
  type ApiPerson,
  type ApiPersonFields,
  type ApiResult
} from './adminApi'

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

export type MutationResult<T> = { ok: true; value: T } | { ok: false; error: string }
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

// idle: no se ha pedido nada. without-organization: la cuenta no administra ninguna organización.
// signed-out: la API respondió 401 y AdminLayout cierra la sesión web.
export type LoadState =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'without-organization'
  | 'unavailable'
  | 'signed-out'

export type AdminStore = AdminData & {
  loadState: LoadState
  load: () => Promise<void>
  clear: () => void
  invitePerson: (input: InvitePersonInput) => Promise<MutationResult<Person>>
  createCourse: (input: CreateCourseInput) => MutationResult<Course>
  createSession: (input: CreateSessionInput) => MutationResult<ClassSession>
  createRecurringSessions: (input: RecurringSessionInput) => MutationResult<RecurringSessionResult>
  updatePerson: (id: string, input: InvitePersonInput) => Promise<MutationResult<Person>>
  updateAdmin: (input: UpdateAdminInput) => Promise<MutationResult<Person>>
  deletePerson: (id: string) => Promise<MutationResult<null>>
  updateCourse: (id: string, input: CreateCourseInput) => MutationResult<Course>
  deleteCourse: (id: string) => MutationResult<null>
  updateSession: (id: string, input: CreateSessionInput) => MutationResult<ClassSession>
  deleteSession: (id: string) => MutationResult<null>
}

// Personas y organización llegan de api-router; cursos y sesiones siguen en este store y
// empiezan vacíos, porque sus profesores y alumnos son personas de la API.
function emptyData(): AdminData {
  return {
    organization: { id: '', name: '', taxId: '' },
    currentPersonId: null,
    people: [],
    courses: [],
    sessions: []
  }
}

// Las pruebas cambian la API por una falsa; la app usa siempre la de HTTP.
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

function adminError(state: AdminData): string | null {
  const person = state.people.find((entry) => entry.id === state.currentPersonId)
  if (
    !person ||
    person.organizationId !== state.organization.id ||
    person.state !== 'active' ||
    !person.roles.includes('admin')
  ) {
    return 'Entra con una cuenta administradora de esta organización.'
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

// Como en el alta del admin: 12.345.678-z y 12345678Z son el mismo documento.
function normalizeDocument(value: string): string {
  return cleanText(value)
    .replace(/[\s.-]/g, '')
    .toUpperCase()
}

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
  if (!firstName) return { ok: false, error: 'Escribe el nombre de la persona.' }
  if (!lastName) return { ok: false, error: 'Escribe los apellidos de la persona.' }
  if (!/^[A-Z0-9]{5,20}$/.test(identificationDocument))
    return { ok: false, error: 'Escribe un DNI, NIE o pasaporte válido.' }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { ok: false, error: 'Escribe un correo válido.' }
  if (birthDate && (!isValidDate(birthDate) || birthDate > today()))
    return { ok: false, error: 'Escribe una fecha de nacimiento válida.' }
  if (phone && !/^\+?[0-9 ]{6,20}$/.test(phone))
    return {
      ok: false,
      error: 'Escribe un teléfono con cifras, espacios y un + inicial.'
    }
  const others = state.people.filter(
    (person) => person.id !== excludedId && person.organizationId === state.organization.id
  )
  if (others.some((person) => person.identificationDocument === identificationDocument))
    return {
      ok: false,
      error: 'Ya existe una persona con ese documento en la organización.'
    }
  if (others.some((person) => person.email.trim().toLowerCase() === email))
    return {
      ok: false,
      error: 'Ya existe una persona con ese correo en la organización.'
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
  input: CreateCourseInput
): MutationResult<Pick<Course, 'name' | 'teacherId' | 'studentIds'>> {
  const name = cleanText(input.name)
  if (!name) return { ok: false, error: 'Escribe el nombre del curso.' }
  const teacher = state.people.find(
    (person) => person.id === input.teacherId && person.organizationId === state.organization.id
  )
  if (!teacher || !teacher.roles.includes('teacher') || teacher.roles.includes('student'))
    return { ok: false, error: 'Selecciona un profesor de la organización.' }
  if (!Array.isArray(input.studentIds))
    return { ok: false, error: 'Selecciona el alumnado del curso.' }
  if (new Set(input.studentIds).size !== input.studentIds.length)
    return { ok: false, error: 'El alumnado del curso no puede contener personas repetidas.' }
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
      return { ok: false, error: 'Selecciona alumnos de la organización.' }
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
  if (!course) return { ok: false, error: 'Selecciona un curso de la organización.' }
  if (!isValidDate(input.date))
    return { ok: false, error: 'Escribe una fecha válida en formato AAAA-MM-DD.' }
  if (!isValidTime(input.startsAt))
    return { ok: false, error: 'Escribe una hora inicial válida en formato HH:mm.' }
  if (!isValidTime(input.endsAt))
    return { ok: false, error: 'Escribe una hora final válida en formato HH:mm.' }
  if (input.endsAt <= input.startsAt)
    return { ok: false, error: 'La hora final debe ser posterior a la inicial en el mismo día.' }
  const room = cleanText(input.room)
  if (!room) return { ok: false, error: 'Escribe el aula de la sesión.' }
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
    return { ok: false, error: 'Escribe fechas válidas en formato AAAA-MM-DD.' }
  if (input.endDate < input.startDate)
    return { ok: false, error: 'La fecha final debe ser igual o posterior a la inicial.' }
  if (
    !Array.isArray(input.weekdays) ||
    input.weekdays.length === 0 ||
    [...input.weekdays].some((day) => !Number.isInteger(day) || day < 0 || day > 6)
  )
    return { ok: false, error: 'Selecciona al menos un día de la semana válido.' }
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
      error: 'El lote supera el máximo de 366 sesiones. Reduce el rango o los días.'
    }
  if (candidateCount === 0)
    return { ok: false, error: 'No hay fechas que coincidan con los días seleccionados.' }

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
  // Un 401 deja la administración vacía y AdminLayout vuelve al login.
  function failed<T>(result: ApiFailure): MutationResult<T> {
    if (result.unauthenticated) set({ ...emptyData(), loadState: 'signed-out' })
    return { ok: false, error: result.error }
  }

  // clear() y cada load() abren una generación nueva. Una respuesta que llega después
  // pertenece a una administración ya cerrada y no toca el store.
  let generation = 0
  const closedResult = {
    ok: false,
    error: 'La administración se ha cerrado antes de terminar. Vuelve a intentarlo.'
  } as const

  function loadFailed(result: ApiFailure): void {
    if (result.unauthenticated) set({ ...emptyData(), loadState: 'signed-out' })
    else set({ ...emptyData(), loadState: 'unavailable' })
  }

  function replacePerson(person: Person): void {
    set({ people: get().people.map((entry) => (entry.id === person.id ? person : entry)) })
  }

  return {
    ...emptyData(),
    loadState: 'idle',
    load: async () => {
      // Solo una carga a la vez: si ya está cargando o cargada, no se repite.
      const { loadState } = get()
      if (loadState !== 'idle' && loadState !== 'unavailable') return
      generation += 1
      const started = generation
      set({ loadState: 'loading' })
      const session = await api.readSessionPerson()
      if (started !== generation) return
      if (!session.ok) return loadFailed(session)
      const person = session.value
      if (person === null || !person.roles.includes('organization_admin')) {
        set({ ...emptyData(), loadState: 'without-organization' })
        return
      }
      const [organization, people] = await Promise.all([
        api.getOrganization(person.organization_id),
        api.listPeople(person.organization_id)
      ])
      if (started !== generation) return
      if (!organization.ok) return loadFailed(organization)
      if (!people.ok) return loadFailed(people)
      counters = { course: 0, session: 0 }
      set({
        ...emptyData(),
        organization: toOrganization(organization.value),
        people: people.value.map(toPerson),
        currentPersonId: person.id,
        loadState: 'ready'
      })
    },
    clear: () => {
      generation += 1
      counters = { course: 0, session: 0 }
      set({ ...emptyData(), loadState: 'idle' })
    },
    invitePerson: async (input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      if (!isRole(input.role)) return { ok: false, error: 'Selecciona el rol profesor o alumno.' }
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
          error: 'No se encuentra la persona en la organización.'
        }
      if (existing.roles.includes('admin'))
        return {
          ok: false,
          error: 'El admin cambia sus datos desde su propia cuenta.'
        }
      if (!isRole(input.role)) return { ok: false, error: 'Selecciona el rol profesor o alumno.' }
      // La SDK solo deja añadir el rol de profesor al admin: un alumno no pasa a profesor.
      if (input.role === 'teacher' && !existing.roles.includes('teacher'))
        return {
          ok: false,
          error: 'Un alumno no puede pasar a profesor. Elimínalo e invítalo como profesor.'
        }
      const result = validatePerson(state, input, id)
      if (!result.ok) return result
      if (input.role !== 'teacher' && state.courses.some((course) => course.teacherId === id))
        return {
          ok: false,
          error: 'Reasigna los cursos de esta persona antes de cambiar su rol.'
        }
      if (
        input.role !== 'student' &&
        state.courses.some((course) => course.studentIds.includes(id))
      )
        return {
          ok: false,
          error: 'Retira sus matrículas antes de cambiar su rol.'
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
          error: 'No se encuentra la persona en la organización.'
        }
      if (typeof input.teaches !== 'boolean')
        return { ok: false, error: 'Indica si también das clase.' }
      const result = validatePerson(state, input, existing.id)
      if (!result.ok) return result
      // api-router encuentra al admin por el correo de Auth0: si cambiara, perdería su organización.
      if (result.value.email !== existing.email)
        return { ok: false, error: 'Tu correo es el de tu acceso a aTempo y no se cambia aquí.' }
      if (!input.teaches && state.courses.some((course) => course.teacherId === existing.id))
        return {
          ok: false,
          error: 'Reasigna tus cursos antes de dejar de ser profesor.'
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
      if (!person) return { ok: false, error: 'No se encuentra la persona en la organización.' }
      if (id === state.currentPersonId)
        return { ok: false, error: 'No puedes eliminar tu propia cuenta administradora.' }
      if (state.courses.some((course) => course.teacherId === id))
        return { ok: false, error: 'Reasigna sus cursos antes de eliminar al profesor.' }
      if (
        state.courses.some(
          (course) =>
            course.organizationId !== state.organization.id && course.studentIds.includes(id)
        )
      )
        return { ok: false, error: 'La persona tiene matrículas fuera de esta organización.' }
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
    createCourse: (input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const result = validateCourse(state, input)
      if (!result.ok) return result
      const course: Course = {
        id: nextId('course', state.courses),
        organizationId: state.organization.id,
        ...result.value
      }
      set({ courses: [...state.courses, course] })
      return { ok: true, value: course }
    },
    updateCourse: (id, input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const existing = state.courses.find(
        (course) => course.id === id && course.organizationId === state.organization.id
      )
      if (!existing) return { ok: false, error: 'No se encuentra el curso en la organización.' }
      const result = validateCourse(state, input)
      if (!result.ok) return result
      const course: Course = { ...existing, ...result.value }
      set({ courses: state.courses.map((entry) => (entry.id === id ? course : entry)) })
      return { ok: true, value: course }
    },
    deleteCourse: (id) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const course = state.courses.find(
        (entry) => entry.id === id && entry.organizationId === state.organization.id
      )
      if (!course) return { ok: false, error: 'No se encuentra el curso en la organización.' }
      if (
        state.sessions.some(
          (session) => session.courseId === id && session.organizationId !== state.organization.id
        )
      )
        return { ok: false, error: 'El curso tiene sesiones fuera de esta organización.' }
      set({
        courses: state.courses.filter((entry) => entry.id !== id),
        sessions: state.sessions.filter(
          (session) => session.courseId !== id || session.organizationId !== state.organization.id
        )
      })
      return { ok: true, value: null }
    },
    createSession: (input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const result = validateSession(state, input)
      if (!result.ok) return result
      const session: ClassSession = {
        id: nextId('session', state.sessions),
        organizationId: state.organization.id,
        ...result.value,
        state: 'scheduled'
      }
      set({ sessions: [...state.sessions, session] })
      return { ok: true, value: session }
    },
    createRecurringSessions: (input) => {
      const state = get()
      const preview = previewRecurringSessions(state, input)
      if (!preview.ok) return preview
      const { newDates, candidateCount, skippedCount } = preview.value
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
    updateSession: (id, input) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const existing = state.sessions.find(
        (session) => session.id === id && session.organizationId === state.organization.id
      )
      if (!existing) return { ok: false, error: 'No se encuentra la sesión en la organización.' }
      if (input.courseId !== existing.courseId)
        return { ok: false, error: 'La sesión debe conservar su curso.' }
      const result = validateSession(state, input)
      if (!result.ok) return result
      const session: ClassSession = { ...existing, ...result.value }
      set({ sessions: state.sessions.map((entry) => (entry.id === id ? session : entry)) })
      return { ok: true, value: session }
    },
    deleteSession: (id) => {
      const state = get()
      const error = adminError(state)
      if (error) return { ok: false, error }
      const session = state.sessions.find(
        (entry) => entry.id === id && entry.organizationId === state.organization.id
      )
      if (!session) return { ok: false, error: 'No se encuentra la sesión en la organización.' }
      if (
        !state.courses.some(
          (course) =>
            course.id === session.courseId && course.organizationId === state.organization.id
        )
      )
        return { ok: false, error: 'Selecciona un curso de la organización.' }
      set({ sessions: state.sessions.filter((entry) => entry.id !== id) })
      return { ok: true, value: null }
    }
  }
})
