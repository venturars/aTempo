import type {
  AdminDirectoryState,
  AdminDirectoryStore,
} from '../domain/admin-directory-state'
import { createSdk } from '../index'
import { AppError } from '../shared/app-error'
import { err, ok } from '../shared/result'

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
