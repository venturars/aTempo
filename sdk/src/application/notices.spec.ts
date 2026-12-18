import type { ClassNotice, NoticeSubmission } from '../domain/class-notice'
import type { ClassNoticeRepository } from '../domain/class-notice-repository'
import type { ClassStudent } from '../domain/attendance-record'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'
import { createListCourseNotices } from './list-course-notices'
import { createListStudentNotices } from './list-student-notices'
import { createSubmitNotice } from './submit-notice'

const today = '2026-12-14'
const createdAt = '2026-12-14T08:30:00.000Z'
const nextDay = '2026-12-15'
const teacherEmail = 'profesor@atempo.test'
const course = {
  id: 'course-ai',
  courseName: 'AI Engineering',
  startsAt: '09:00',
  endsAt: '18:00',
  teacherEmail,
}
const students: readonly ClassStudent[] = [
  { studentId: 'ada', name: 'Ada', email: 'ada@clase.test' },
  { studentId: 'victor', name: 'Víctor', email: 'victor@clase.test' },
]
const adaLate = {
  id: '5b1f0c2e-8d4a-4f6b-9a3e-2c7d1e0f4a11',
  kind: 'late' as const,
  date: nextDay,
  arrivalTime: '09:30',
  reason: 'Tren',
}

type StoringRepository = ClassNoticeRepository & {
  readonly stored: ClassNotice[]
}

// Como la base real: con un identificador ya guardado devuelve el aviso guardado.
function memoryNotices(): StoringRepository {
  const stored: ClassNotice[] = []
  return {
    stored,
    async add(notice) {
      const existing = stored.find(({ id }) => id === notice.id)
      if (existing !== undefined) {
        return ok({ notice: existing, created: false })
      }
      stored.push(notice)
      return ok({ notice, created: true })
    },
    async listByCourse(courseId) {
      return ok(stored.filter((notice) => notice.courseId === courseId))
    },
    async listByStudent(studentId) {
      return ok(stored.filter((notice) => notice.studentId === studentId))
    },
  }
}

function submitAs(
  notices: ClassNoticeRepository,
  email: string,
  submission: NoticeSubmission,
  overrides: { createdAt?: string } = {},
) {
  return createSubmitNotice({ notices })({
    email,
    students,
    course,
    submission,
    today,
    createdAt: overrides.createdAt ?? createdAt,
  })
}

function errorReason(result: Result<unknown>): string | undefined {
  if (result.ok) {
    throw new Error('Se esperaba un error')
  }
  return result.error.reason
}

describe('submitNotice', () => {
  it.each(['2026-12-19', '2026-12-20'])(
    'allows a weekend class only when the trusted composition enables it: %s',
    async (date) => {
      const submission = { ...adaLate, date }
      const normal = await submitAs(
        memoryNotices(),
        'ada@clase.test',
        submission,
      )
      expect(errorReason(normal)).toBe('NOTICE_NO_CLASS_THAT_DAY')
      const submit = createSubmitNotice({
        notices: memoryNotices(),
        allowWeekendClasses: true,
      })
      const real = await submit({
        email: 'ada@clase.test',
        students,
        course,
        submission,
        today,
        createdAt,
      })
      expect(real.ok).toBe(true)
      const outsider = await submit({
        email: 'nobody@clase.test',
        students,
        course,
        submission,
        today,
        createdAt,
      })
      expect(errorReason(outsider)).toBe('STUDENT_NOT_ENROLLED')
      const invalidTime = await submit({
        email: 'ada@clase.test',
        students,
        course,
        submission: { ...submission, arrivalTime: '22:00' },
        today,
        createdAt,
      })
      expect(errorReason(invalidTime)).toBe('NOTICE_ARRIVAL_OUT_OF_CLASS')
    },
  )
  it('stores a late arrival with the student, class and trimmed reason', async () => {
    const notices = memoryNotices()

    const result = await submitAs(notices, 'ADA@clase.test', {
      ...adaLate,
      reason: '  Tren  ',
    })

    expect(result).toEqual({
      ok: true,
      value: {
        created: true,
        notice: {
          id: adaLate.id,
          courseId: course.id,
          courseName: course.courseName,
          studentId: 'ada',
          studentName: 'Ada',
          kind: 'late',
          date: nextDay,
          arrivalTime: '09:30',
          reason: 'Tren',
          createdAt,
        },
      },
    })
    expect(notices.stored).toHaveLength(1)
  })

  it('stores an absence without arrival time', async () => {
    const notices = memoryNotices()

    const result = await submitAs(notices, 'victor@clase.test', {
      id: 'b7e2a9d4-1c3f-4e8a-8b5d-6f0a2c9e1d37',
      kind: 'absence',
      date: nextDay,
    })

    expect(result.ok && result.value.notice).toMatchObject({
      studentId: 'victor',
      kind: 'absence',
      arrivalTime: null,
      reason: null,
    })
  })

  it('keeps a reason of exactly 500 characters and stores a blank one as absent', async () => {
    const notices = memoryNotices()

    const longest = await submitAs(notices, 'ada@clase.test', {
      id: 'c1d2e3f4-0a1b-4c2d-8e3f-4a5b6c7d8e9f',
      kind: 'absence',
      date: nextDay,
      reason: 'a'.repeat(500),
    })
    const blank = await submitAs(notices, 'victor@clase.test', {
      id: 'd2e3f4a5-1b2c-4d3e-9f4a-5b6c7d8e9f0a',
      kind: 'absence',
      date: nextDay,
      reason: '   ',
    })

    expect(longest.ok).toBe(true)
    expect(blank.ok && blank.value.notice.reason).toBeNull()
  })

  it.each<{
    name: string
    submission: Omit<NoticeSubmission, 'id'>
    reason: string
  }>([
    {
      name: 'a past date',
      submission: { kind: 'absence', date: '2026-12-11' },
      reason: 'NOTICE_DATE_PAST',
    },
    {
      name: 'a Saturday',
      submission: { kind: 'absence', date: '2026-12-19' },
      reason: 'NOTICE_NO_CLASS_THAT_DAY',
    },
    {
      name: 'a late arrival without time',
      submission: { kind: 'late', date: nextDay },
      reason: 'NOTICE_ARRIVAL_REQUIRED',
    },
    {
      name: 'a late arrival before the class starts',
      submission: { kind: 'late', date: nextDay, arrivalTime: '08:59' },
      reason: 'NOTICE_ARRIVAL_OUT_OF_CLASS',
    },
    {
      name: 'a late arrival at the start of the class',
      submission: { kind: 'late', date: nextDay, arrivalTime: '09:00' },
      reason: 'NOTICE_ARRIVAL_OUT_OF_CLASS',
    },
    {
      name: 'a late arrival at the end of the class',
      submission: { kind: 'late', date: nextDay, arrivalTime: '18:00' },
      reason: 'NOTICE_ARRIVAL_OUT_OF_CLASS',
    },
    {
      name: 'an absence with an arrival time',
      submission: { kind: 'absence', date: nextDay, arrivalTime: '09:30' },
      reason: 'NOTICE_ARRIVAL_NOT_ALLOWED',
    },
    {
      name: 'a reason over 500 characters',
      submission: {
        kind: 'absence',
        date: nextDay,
        reason: 'a'.repeat(501),
      },
      reason: 'NOTICE_REASON_TOO_LONG',
    },
  ])(
    'rejects $name with a stable code and stores nothing',
    async ({ submission, reason }) => {
      const notices = memoryNotices()

      const result = await submitAs(notices, 'ada@clase.test', {
        id: adaLate.id,
        ...submission,
      })

      expect(errorReason(result)).toBe(reason)
      expect(notices.stored).toHaveLength(0)
    },
  )

  it('rejects a student who is not enrolled in the class', async () => {
    const notices = memoryNotices()

    const result = await submitAs(notices, 'intruso@clase.test', adaLate)

    expect(errorReason(result)).toBe('STUDENT_NOT_ENROLLED')
    expect(notices.stored).toHaveLength(0)
  })

  it('answers with the stored notice when the same id is sent again', async () => {
    const notices = memoryNotices()
    await submitAs(notices, 'ada@clase.test', adaLate)

    const resent = await submitAs(notices, 'ada@clase.test', adaLate, {
      createdAt: '2026-12-14T08:45:00.000Z',
    })

    expect(resent).toMatchObject({
      ok: true,
      value: { created: false, notice: { createdAt } },
    })
    expect(notices.stored).toHaveLength(1)
  })

  it('rejects a reused id with other data and keeps the original notice', async () => {
    const notices = memoryNotices()
    await submitAs(notices, 'ada@clase.test', adaLate)

    const changed = await submitAs(notices, 'ada@clase.test', {
      ...adaLate,
      reason: 'Otro motivo',
    })

    expect(errorReason(changed)).toBe('NOTICE_ID_TAKEN')
    expect(notices.stored).toEqual([
      expect.objectContaining({ id: adaLate.id, reason: 'Tren' }),
    ])
  })

  it('passes a storage failure through without a notice', async () => {
    const failing: ClassNoticeRepository = {
      add: async () =>
        err(
          new AppError(
            'PERSISTENCE',
            'El servicio de avisos no está disponible.',
          ),
        ),
      listByCourse: async () => ok([]),
      listByStudent: async () => ok([]),
    }

    const result = await submitAs(failing, 'ada@clase.test', adaLate)

    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.code).toBe('PERSISTENCE')
  })
})

describe('listCourseNotices', () => {
  async function storedWithTwoStudents() {
    const notices = memoryNotices()
    await submitAs(notices, 'ada@clase.test', adaLate)
    await submitAs(notices, 'victor@clase.test', {
      id: 'b7e2a9d4-1c3f-4e8a-8b5d-6f0a2c9e1d37',
      kind: 'absence',
      date: nextDay,
    })
    return notices
  }

  it('lists the class notices for its teacher, whatever the email case', async () => {
    const notices = await storedWithTwoStudents()
    const listCourseNotices = createListCourseNotices({ notices })

    const result = await listCourseNotices({
      email: ' PROFESOR@atempo.test ',
      students,
      course,
    })

    expect(
      result.ok && result.value.map(({ studentName }) => studentName),
    ).toEqual(['Ada', 'Víctor'])
  })

  it('answers FORBIDDEN without reading notices to any other account', async () => {
    const notices = await storedWithTwoStudents()
    const listByCourse = jest.spyOn(notices, 'listByCourse')
    const listCourseNotices = createListCourseNotices({ notices })

    for (const email of ['ada@clase.test', 'otro@atempo.test']) {
      const result = await listCourseNotices({ email, students, course })

      expect(result.ok).toBe(false)
      expect(!result.ok && result.error.code).toBe('FORBIDDEN')
      expect(!result.ok && JSON.stringify(result.error)).not.toContain('Tren')
    }
    expect(listByCourse).not.toHaveBeenCalled()
  })

  it('names a notice of a student who has left the class by its id', async () => {
    const notices = memoryNotices()
    await submitAs(notices, 'ada@clase.test', adaLate)
    const withoutAda = students.filter(({ studentId }) => studentId !== 'ada')
    const listCourseNotices = createListCourseNotices({ notices })

    const result = await listCourseNotices({
      email: teacherEmail,
      students: withoutAda,
      course,
    })

    expect(result.ok && result.value[0]?.studentName).toBe('ada')
  })
})

describe('listStudentNotices', () => {
  it('returns only the notices of the student who asks', async () => {
    const notices = memoryNotices()
    await submitAs(notices, 'ada@clase.test', adaLate)
    await submitAs(notices, 'victor@clase.test', {
      id: 'b7e2a9d4-1c3f-4e8a-8b5d-6f0a2c9e1d37',
      kind: 'absence',
      date: nextDay,
    })
    const listStudentNotices = createListStudentNotices({ notices })

    const result = await listStudentNotices({
      email: 'ada@clase.test',
      students,
      course,
    })

    expect(result.ok && result.value.map(({ id }) => id)).toEqual([adaLate.id])
  })

  it('answers STUDENT_NOT_ENROLLED for an account outside the class', async () => {
    const notices = memoryNotices()
    const listByStudent = jest.spyOn(notices, 'listByStudent')
    const listStudentNotices = createListStudentNotices({ notices })

    const result = await listStudentNotices({
      email: 'profesor@atempo.test',
      students,
      course,
    })

    expect(errorReason(result)).toBe('STUDENT_NOT_ENROLLED')
    expect(listByStudent).not.toHaveBeenCalled()
  })
})
