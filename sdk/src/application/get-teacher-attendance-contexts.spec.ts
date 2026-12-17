import type { OrganizationPerson } from '../domain/person'
import type { PlanningCourse, ScheduledSessionRecord } from '../domain/planning'
import { InMemoryPersonRepository } from '../infrastructure/in-memory-person-repository'
import { InMemoryPlanningRepository } from '../infrastructure/in-memory-planning-repository'
import { createGetTeacherAttendanceContexts } from './get-teacher-attendance-contexts'

const teacher: OrganizationPerson = {
  id: '00000000-0000-4000-8000-000000000001',
  organizationId: '00000000-0000-4000-8000-000000000002',
  identificationDocument: '11223344C',
  email: 'teacher@example.test',
  firstName: 'Ada',
  lastName: 'López',
  birthDate: null,
  phone: null,
  invitationStatus: 'active',
  roles: ['teacher'],
}
const student: OrganizationPerson = {
  ...teacher,
  id: '00000000-0000-4000-8000-000000000003',
  email: 'student@example.test',
  roles: ['student'],
}
const pending: OrganizationPerson = {
  ...student,
  id: '00000000-0000-4000-8000-000000000004',
  email: 'pending@example.test',
  invitationStatus: 'pending',
}
const course: PlanningCourse = {
  id: '00000000-0000-4000-8000-000000000005',
  organizationId: teacher.organizationId,
  name: 'Course',
  teacherId: teacher.id,
  studentIds: [student.id, pending.id],
  version: 1,
}
const session: ScheduledSessionRecord = {
  id: '00000000-0000-4000-8000-000000000006',
  courseId: course.id,
  organizationId: course.organizationId,
  date: '2026-12-12',
  startsAt: '09:30',
  endsAt: '10:30',
  room: 'Room',
}

describe('teacher attendance contexts', () => {
  const getContexts = createGetTeacherAttendanceContexts({
    persons: new InMemoryPersonRepository([teacher, student, pending]),
    planning: new InMemoryPlanningRepository([course], [session]),
  })

  it('only returns active enrolled students for the assigned teacher and session', async () => {
    const result = await getContexts({
      actorEmail: teacher.email,
      sessionId: session.id,
    })
    expect(result).toMatchObject({
      ok: true,
      value: [
        {
          session: { id: session.id, courseId: course.id },
          students: [{ studentId: student.id, email: student.email }],
        },
      ],
    })
  })

  it('does not expose sessions to other actors or unassigned session IDs', async () => {
    expect(await getContexts({ actorEmail: student.email })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    })
    expect(
      await getContexts({ actorEmail: teacher.email, sessionId: 'other' }),
    ).toEqual({ ok: true, value: [] })
  })

  it('uses the Madrid offset for the actual scheduled day, including daylight saving', async () => {
    const summer = { ...session, date: '2026-07-12' }
    const winter = {
      ...session,
      date: '2026-12-12',
      id: '00000000-0000-4000-8000-000000000007',
    }
    const get = createGetTeacherAttendanceContexts({
      persons: new InMemoryPersonRepository([teacher, student]),
      planning: new InMemoryPlanningRepository([course], [summer, winter]),
    })
    const result = await get({ actorEmail: teacher.email })
    expect(result).toMatchObject({
      ok: true,
      value: [
        {
          session: {
            startsAt: '2026-07-12T09:30:00+02:00',
            endsAt: '2026-07-12T10:30:00+02:00',
          },
        },
        {
          session: {
            startsAt: '2026-12-12T09:30:00+01:00',
            endsAt: '2026-12-12T10:30:00+01:00',
          },
        },
      ],
    })
  })

  it('rejects a nonexistent time during the spring clock change', async () => {
    const get = createGetTeacherAttendanceContexts({
      persons: new InMemoryPersonRepository([teacher, student]),
      planning: new InMemoryPlanningRepository(
        [course],
        [
          {
            ...session,
            date: '2026-03-29',
            startsAt: '02:30',
            endsAt: '04:00',
          },
        ],
      ),
    })
    expect(await get({ actorEmail: teacher.email })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    })
  })
})
