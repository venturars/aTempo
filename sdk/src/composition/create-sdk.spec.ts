import { InMemoryPersonRepository } from '../infrastructure/in-memory-person-repository'
import { asEmail } from '../domain/email'
import { asIdentificationDocument } from '../domain/identifier'
import { asUuid } from '../domain/scalars'
import { asNonEmptyText } from '../domain/text'
import type {
  AdminDirectoryState,
  AdminDirectoryStore,
} from '../domain/admin-directory-state'
import type { TeacherSessionRepository } from '../domain/teacher-session-repository'
import { AppError } from '../shared/app-error'
import { err, ok } from '../shared/result'
import { createSdk } from './create-sdk'
import { readPersistenceMode } from './persistence-mode'

const emptyStore: AdminDirectoryStore = {
  read: async () => ok({ revision: 0, state: null }),
  save: async () => ok(true),
}

const sessionRepository = {} as TeacherSessionRepository

describe('readPersistenceMode', () => {
  it('usa desarrollo sin variable y acepta production', () => {
    expect(readPersistenceMode({})).toBe('development')
    expect(readPersistenceMode({ ATEMPO_PERSISTENCE: 'production' })).toBe(
      'production',
    )
  })

  it('rechaza un valor desconocido sin mostrarlo', () => {
    expect(() => readPersistenceMode({ ATEMPO_PERSISTENCE: 'prod' })).toThrow(
      'ATEMPO_PERSISTENCE admite solo «development» o «production».',
    )
  })
})

describe('createSdk en desarrollo', () => {
  it('compone con los dobles en memoria sin configuración', () => {
    const sdk = createSdk({ persistence: 'development' })

    expect(sdk.usesPersistentDirectory).toBe(false)
  })
})

describe('createSdk en producción', () => {
  it('falla al arrancar sin directorio persistente y no muestra valores', () => {
    expect(() => createSdk({ persistence: 'production' })).toThrow(
      'API_POSTGRESQL_URL y ATEMPO_ADMIN_STATE_TOKEN',
    )
  })

  it('falla si falta la URL de sesiones y no hay repositorio', () => {
    expect(() =>
      createSdk({
        persistence: 'production',
        adminState: emptyStore,
        readSqliteApiUrl: () => '',
      }),
    ).toThrow('API_SQLITE_URL')
  })

  it('usa el directorio persistente y el repositorio de sesiones inyectado', () => {
    const sdk = createSdk({
      persistence: 'production',
      adminState: emptyStore,
      teacherSessionRepository: sessionRepository,
    })

    expect(sdk.usesPersistentDirectory).toBe(true)
    expect(sdk.teacherSessions).toBeDefined()
  })

  it('lee las sesiones del servicio por HTTP y no de un mapa local', async () => {
    const requested: string[] = []
    const sdk = createSdk({
      persistence: 'production',
      adminState: emptyStore,
      readSqliteApiUrl: () => 'http://api-sqlite:3002',
      sqliteFetch: async (path) => {
        requested.push(path)
        return { status: 200, json: async () => null }
      },
    })

    // Sin sesión abierta el fichaje falla, pero la lectura ya pasó por el servicio.
    await sdk.teacherSessions.checkIn({
      students: [],
      email: 'ada@clase.test',
      code: '000000',
      now: 0,
    })

    expect(requested).toEqual(['http://api-sqlite:3002/teacher-sessions/open'])
  })
})

describe('listRosterStudents', () => {
  it('devuelve solo las personas con rol de alumno del directorio', async () => {
    const persons = new InMemoryPersonRepository()
    const organizationId = asUuid('22222222-2222-2222-2222-222222222222')
    const base = {
      organizationId,
      identificationDocument: asIdentificationDocument('12345678A'),
      birthDate: null,
      phone: null,
      invitationStatus: 'active' as const,
    }
    await persons.save({
      ...base,
      id: asUuid('33333333-3333-3333-3333-333333333333'),
      email: asEmail('ada.lopez@clase.test'),
      firstName: asNonEmptyText('Ada'),
      lastName: asNonEmptyText('López'),
      roles: ['student'],
    })
    await persons.save({
      ...base,
      id: asUuid('11111111-1111-1111-1111-111111111111'),
      email: asEmail('profesor@atempo.test'),
      firstName: asNonEmptyText('Ventura'),
      lastName: asNonEmptyText('Rodríguez'),
      identificationDocument: asIdentificationDocument('87654321B'),
      roles: ['teacher'],
    })
    const sdk = createSdk({ persistence: 'development', persons })

    const result = await sdk.listRosterStudents(undefined)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.map((student) => student.email)).toEqual([
      'ada.lopez@clase.test',
    ])
  })
})

const organizationId = '00000000-0000-4000-8000-000000000001'
const studentId = '00000000-0000-4000-8000-000000000002'
const courseId = '00000000-0000-4000-8000-000000000003'
const teacherId = '00000000-0000-4000-8000-000000000004'
const query = {
  actorEmail: 'alumna@atempo.test',
  date: '2026-12-12',
  time: '09:00',
}
const state: AdminDirectoryState = {
  version: 1,
  organizations: [],
  people: [
    {
      id: studentId,
      organizationId,
      identificationDocument: '11223344C',
      email: query.actorEmail,
      firstName: 'Ada',
      lastName: 'López',
      birthDate: null,
      phone: null,
      invitationStatus: 'active',
      roles: ['student'],
    },
  ],
  courses: [],
  enrollments: [],
  planningCourses: [
    {
      id: courseId,
      organizationId,
      name: 'Matemáticas',
      teacherId,
      studentIds: [studentId],
      version: 1,
    },
  ],
  sessions: [
    {
      id: '00000000-0000-4000-8000-000000000005',
      organizationId,
      courseId,
      date: query.date,
      startsAt: '09:30',
      endsAt: '10:30',
      room: 'Aula 1',
    },
  ],
}

describe('persistent getNextScheduledSession', () => {
  it('finds active and pending people in the persistent directory and propagates failures', async () => {
    const error = new AppError('PERSISTENCE', 'Directorio no disponible.')
    const existing = state.people[0]
    const read = jest
      .fn<ReturnType<AdminDirectoryStore['read']>, []>()
      .mockResolvedValueOnce(ok({ revision: 1, state }))
      .mockResolvedValueOnce(
        ok({
          revision: 2,
          state: {
            ...state,
            people: [{ ...existing, invitationStatus: 'pending' }],
          },
        }),
      )
      .mockResolvedValueOnce(err(error))
    const save = jest.fn<
      ReturnType<AdminDirectoryStore['save']>,
      Parameters<AdminDirectoryStore['save']>
    >()
    const sdk = createSdk({ adminState: { read, save } })

    expect(await sdk.hasDirectoryPerson({ email: existing.email })).toEqual(
      ok(true),
    )
    expect(await sdk.hasDirectoryPerson({ email: existing.email })).toEqual(
      ok(true),
    )
    expect(await sdk.hasDirectoryPerson({ email: existing.email })).toEqual(
      err(error),
    )
  })
  it('uses the current directory revision with one read and no writes per query', async () => {
    const [course] = state.planningCourses
    const [session] = state.sessions
    const reprogrammed: AdminDirectoryState = {
      ...state,
      planningCourses: [{ ...course, name: 'Álgebra', version: 2 }],
      sessions: [{ ...session, startsAt: '10:00', version: 1 }],
    }
    const read = jest
      .fn<ReturnType<AdminDirectoryStore['read']>, []>()
      .mockResolvedValueOnce(ok({ revision: 1, state }))
      .mockResolvedValueOnce(ok({ revision: 2, state: reprogrammed }))
    const save = jest.fn<
      ReturnType<AdminDirectoryStore['save']>,
      Parameters<AdminDirectoryStore['save']>
    >()
    const sdk = createSdk({ adminState: { read, save } })

    expect(await sdk.getNextScheduledSession(query)).toStrictEqual({
      ok: true,
      value: { date: query.date, startsAt: '09:30', courseName: 'Matemáticas' },
    })
    expect(read).toHaveBeenCalledTimes(1)
    expect(save).not.toHaveBeenCalled()

    expect(await sdk.getNextScheduledSession(query)).toStrictEqual({
      ok: true,
      value: { date: query.date, startsAt: '10:00', courseName: 'Álgebra' },
    })
    expect(read).toHaveBeenCalledTimes(2)
    expect(save).not.toHaveBeenCalled()
  })

  it('preserves the directory persistence error and reads again on retry', async () => {
    const error = new AppError('PERSISTENCE', 'No se pudo leer el directorio.')
    const read = jest
      .fn<ReturnType<AdminDirectoryStore['read']>, []>()
      .mockResolvedValueOnce(err(error))
      .mockResolvedValueOnce(
        ok({ revision: 1, state: { ...state, sessions: [] } }),
      )
    const save = jest.fn<
      ReturnType<AdminDirectoryStore['save']>,
      Parameters<AdminDirectoryStore['save']>
    >()
    const sdk = createSdk({ adminState: { read, save } })

    const result = await sdk.getNextScheduledSession(query)

    expect(result.ok).toBe(false)
    expect(result.ok ? undefined : result.error).toBe(error)
    expect(await sdk.getNextScheduledSession(query)).toStrictEqual({
      ok: true,
      value: null,
    })
    expect(read).toHaveBeenCalledTimes(2)
    expect(save).not.toHaveBeenCalled()
  })
})
