import { createListStudentNotices } from './list-student-notices'

it('labels each personal notice by its own course, including unknown courses', async () => {
  const notice = {
    id: 'notice-1',
    courseId: 'course-a',
    studentId: 'student',
    kind: 'absence' as const,
    date: '2026-12-16',
    arrivalTime: null,
    reason: null,
    createdAt: '2026-12-16T08:00:00Z',
  }
  const listStudentNotices = createListStudentNotices({
    notices: {
      listByStudent: async () => ({
        ok: true,
        value: [
          notice,
          { ...notice, id: 'notice-2', courseId: 'course-b' },
          { ...notice, id: 'notice-3', courseId: 'deleted' },
        ],
      }),
    },
  })
  const result = await listStudentNotices({
    email: 'student@example.test',
    students: [
      { studentId: 'student', email: 'student@example.test', name: 'Student' },
    ],
    course: {
      id: 'example',
      courseName: 'Example',
      startsAt: '09:00',
      endsAt: '10:00',
      teacherEmail: 'teacher@example.test',
    },
    courses: [
      { id: 'course-a', courseName: 'Course A' },
      { id: 'course-b', courseName: 'Course B' },
    ],
  })
  expect(result).toMatchObject({
    ok: true,
    value: [
      { courseName: 'Course A' },
      { courseName: 'Course B' },
      { courseName: 'Curso no disponible' },
    ],
  })
})
