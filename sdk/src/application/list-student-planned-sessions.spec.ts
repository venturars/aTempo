import type { OrganizationPerson } from '../domain/person'
import type { PlanningCourse, ScheduledSessionRecord } from '../domain/planning'
import { InMemoryPersonRepository } from '../infrastructure/in-memory-person-repository'
import { InMemoryPlanningRepository } from '../infrastructure/in-memory-planning-repository'
import { createListStudentPlannedSessions } from './list-student-planned-sessions'

const student: OrganizationPerson = {
  id: '00000000-0000-4000-8000-000000000001',
  organizationId: '00000000-0000-4000-8000-000000000002',
  identificationDocument: '11223344C',
  email: 'student@example.test',
  firstName: 'Ada',
  lastName: 'Lopez',
  birthDate: null,
  phone: null,
  invitationStatus: 'active',
  roles: ['student'],
}
const teacher: OrganizationPerson = {
  ...student,
  id: '00000000-0000-4000-8000-000000000004',
  email: 'teacher@example.test',
  roles: ['teacher'],
}
const course: PlanningCourse = {
  id: '00000000-0000-4000-8000-000000000003',
  organizationId: student.organizationId,
  name: 'Course',
  teacherId: teacher.id,
  studentIds: [student.id],
  version: 1,
}
const session: ScheduledSessionRecord = {
  id: '00000000-0000-4000-8000-000000000005',
  organizationId: student.organizationId,
  courseId: course.id,
  date: '2026-12-16',
  startsAt: '09:00',
  endsAt: '10:00',
  room: 'Room',
}

it('returns only sessions of courses where the active student is enrolled in the same organization', async () => {
  const otherCourse = {
    ...course,
    id: '00000000-0000-4000-8000-000000000006',
    studentIds: [],
  }
  const crossOrgSession = {
    ...session,
    id: '00000000-0000-4000-8000-000000000007',
    organizationId: '00000000-0000-4000-8000-000000000008',
  }
  const lookup = createListStudentPlannedSessions({
    persons: new InMemoryPersonRepository([student, teacher]),
    planning: new InMemoryPlanningRepository(
      [course, otherCourse],
      [
        session,
        crossOrgSession,
        {
          ...session,
          id: '00000000-0000-4000-8000-000000000009',
          courseId: otherCourse.id,
        },
      ],
    ),
  })
  const result = await lookup({ actorEmail: student.email, date: session.date })
  expect(result).toMatchObject({
    ok: true,
    value: [
      {
        session: { id: session.id },
        student: { studentId: student.id },
        course: { id: course.id },
      },
    ],
  })
})

it('lists enrolled courses independently of sessions and rejects ineligible identities', async () => {
  const { createListStudentCourses } = await import('./list-student-courses')
  const planning = new InMemoryPlanningRepository([
    course,
    { ...course, id: '00000000-0000-4000-8000-000000000006', studentIds: [] },
    {
      ...course,
      id: '00000000-0000-4000-8000-000000000007',
      organizationId: '00000000-0000-4000-8000-000000000008',
    },
  ])
  const lookup = createListStudentCourses({
    persons: new InMemoryPersonRepository([student]),
    planning,
  })
  expect(await lookup({ actorEmail: student.email })).toMatchObject({
    ok: true,
    value: { courses: [{ id: course.id }], student: { studentId: student.id } },
  })
  planning.saveCourse({ ...course, studentIds: [] })
  expect(await lookup({ actorEmail: student.email })).toMatchObject({
    ok: true,
    value: { courses: [] },
  })
  for (const person of [
    { ...student, invitationStatus: 'pending' as const },
    { ...student, roles: ['teacher'] as OrganizationPerson['roles'] },
  ]) {
    const denied = createListStudentCourses({
      persons: new InMemoryPersonRepository([person]),
      planning,
    })
    expect((await denied({ actorEmail: student.email })).ok).toBe(false)
  }
})
