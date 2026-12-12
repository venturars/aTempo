import type { OrganizationPerson } from '../domain/person'
import type { PlanningCourse, ScheduledSessionRecord } from '../domain/planning'
import { InMemoryPersonRepository } from '../infrastructure/in-memory-person-repository'
import { InMemoryPlanningRepository } from '../infrastructure/in-memory-planning-repository'
import { createGetNextScheduledSession } from './get-next-scheduled-session'

const student: OrganizationPerson = {
  id: '00000000-0000-4000-8000-000000000001',
  organizationId: '00000000-0000-4000-8000-000000000002',
  identificationDocument: '11223344C',
  email: 'alumna@atempo.test',
  firstName: 'Ada',
  lastName: 'López',
  birthDate: null,
  phone: null,
  invitationStatus: 'active',
  roles: ['student'],
}
const course: PlanningCourse = {
  id: '00000000-0000-4000-8000-000000000003',
  organizationId: student.organizationId,
  name: 'Matemáticas',
  teacherId: '00000000-0000-4000-8000-000000000004',
  studentIds: [student.id],
  version: 1,
}
const session: ScheduledSessionRecord = {
  id: '00000000-0000-4000-8000-000000000005',
  organizationId: course.organizationId,
  courseId: course.id,
  date: '2026-12-12',
  startsAt: '09:30',
  endsAt: '10:30',
  room: 'Aula 1',
}
const query = { actorEmail: student.email, date: session.date, time: '09:00' }

describe('getNextScheduledSession', () => {
  it("selects the earliest future session across the student's courses", async () => {
    const otherEnrolled: PlanningCourse = {
      ...course,
      id: '00000000-0000-4000-8000-000000000006',
      name: 'Historia',
    }
    const notEnrolled: PlanningCourse = {
      ...course,
      id: '00000000-0000-4000-8000-000000000007',
      studentIds: [],
    }
    const otherOrganization: PlanningCourse = {
      ...course,
      id: '00000000-0000-4000-8000-000000000008',
      organizationId: '00000000-0000-4000-8000-000000000009',
    }
    const planning = new InMemoryPlanningRepository(
      [otherEnrolled, notEnrolled, otherOrganization, course],
      [
        {
          ...session,
          id: '00000000-0000-4000-8000-000000000010',
          courseId: otherEnrolled.id,
          startsAt: '10:00',
        },
        {
          ...session,
          id: '00000000-0000-4000-8000-000000000011',
          courseId: notEnrolled.id,
          startsAt: '09:10',
        },
        {
          ...session,
          id: '00000000-0000-4000-8000-000000000012',
          organizationId: otherOrganization.organizationId,
          courseId: otherOrganization.id,
          startsAt: '09:05',
        },
        {
          ...session,
          id: '00000000-0000-4000-8000-000000000013',
          startsAt: '08:30',
        },
        session,
      ],
    )
    const listSessions = jest.spyOn(planning, 'listSessions')
    const getNextScheduledSession = createGetNextScheduledSession({
      persons: new InMemoryPersonRepository([student]),
      planning,
    })

    expect(await getNextScheduledSession(query)).toStrictEqual({
      ok: true,
      value: {
        date: '2026-12-12',
        startsAt: '09:30',
        courseName: 'Matemáticas',
      },
    })
    expect(listSessions).toHaveBeenCalledTimes(2)
    expect(listSessions).toHaveBeenCalledWith(course.id)
    expect(listSessions).toHaveBeenCalledWith(otherEnrolled.id)
  })

  it('returns null without enrollments or future sessions', async () => {
    const persons = new InMemoryPersonRepository([student])
    const withoutEnrollments = createGetNextScheduledSession({
      persons,
      planning: new InMemoryPlanningRepository(
        [{ ...course, studentIds: [] }],
        [session],
      ),
    })
    const withoutFutureSessions = createGetNextScheduledSession({
      persons,
      planning: new InMemoryPlanningRepository(
        [course],
        [{ ...session, startsAt: query.time }],
      ),
    })

    expect(await withoutEnrollments(query)).toStrictEqual({
      ok: true,
      value: null,
    })
    expect(await withoutFutureSessions(query)).toStrictEqual({
      ok: true,
      value: null,
    })
  })

  it('forbids an identity without a student role', async () => {
    const planning = new InMemoryPlanningRepository([course], [session])
    const listCourses = jest.spyOn(planning, 'listCourses')
    const getNextScheduledSession = createGetNextScheduledSession({
      persons: new InMemoryPersonRepository([
        { ...student, roles: ['teacher'] },
      ]),
      planning,
    })

    expect(await getNextScheduledSession(query)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    })
    expect(
      await getNextScheduledSession({
        ...query,
        actorEmail: 'desconocido@atempo.test',
      }),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(listCourses).not.toHaveBeenCalled()
  })

  it('ignores sessions that belong to a different course or organization', async () => {
    const planning = new InMemoryPlanningRepository([course])
    jest.spyOn(planning, 'listSessions').mockReturnValue([
      {
        ...session,
        courseId: '00000000-0000-4000-8000-000000000006',
        startsAt: '09:05',
      },
      {
        ...session,
        organizationId: '00000000-0000-4000-8000-000000000007',
        startsAt: '09:10',
      },
      session,
    ])
    const getNextScheduledSession = createGetNextScheduledSession({
      persons: new InMemoryPersonRepository([student]),
      planning,
    })

    expect(await getNextScheduledSession(query)).toStrictEqual({
      ok: true,
      value: {
        date: '2026-12-12',
        startsAt: '09:30',
        courseName: 'Matemáticas',
      },
    })
  })
})
