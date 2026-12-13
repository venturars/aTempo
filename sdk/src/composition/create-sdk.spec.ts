import { InMemoryPersonRepository } from '../infrastructure/in-memory-person-repository'
import { asEmail } from '../domain/email'
import { asIdentificationDocument } from '../domain/identifier'
import { asUuid } from '../domain/scalars'
import { asNonEmptyText } from '../domain/text'
import { ok } from '../shared/result'
import type { AdminDirectoryStore } from '../domain/admin-directory-state'
import type { TeacherSessionRepository } from '../domain/teacher-session-repository'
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
