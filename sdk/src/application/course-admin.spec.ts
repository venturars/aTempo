import { createSdk } from '../composition/create-sdk'
import type { Result } from '../shared/result'

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

async function directory() {
  const sdk = createSdk()
  const { organization, person: admin } = valueOf(
    await sdk.createOrganization({
      name: 'Organización de prueba',
      taxId: 'B87654321',
      firstName: 'Ada',
      lastName: 'López',
      identificationDocument: '12345678A',
      email: 'ada@example.test',
    }),
  )
  const student = valueOf(
    await sdk.invitePerson({
      organizationId: organization.id,
      firstName: 'Grace',
      lastName: 'Hopper',
      identificationDocument: '87654321B',
      email: 'grace@example.test',
      role: 'student',
    }),
  )
  const courseFields = {
    organizationId: organization.id,
    name: 'Historia de la informática',
    acronym: 'HIS',
    startAt: '2026-03-01T10:00:00Z',
    endAt: '2026-07-01T10:00:00Z',
    contractAddress: '0x0000000000000000000000000000000000000001',
  }
  return { sdk, organization, courseFields, admin, student }
}

describe('Course directory writes with enrolments', () => {
  it('creates one course on concurrent retry and keeps the original set on invalid edit', async () => {
    const { sdk, organization, courseFields, admin, student } =
      await directory()
    const input = { ...courseFields, personIds: [student.id] }
    const [created, retried] = await Promise.all([
      sdk.createCourse(input),
      sdk.createCourse(input),
    ])
    const course = valueOf(created)
    expect(valueOf(retried).id).toBe(course.id)

    const courseScope = { organizationId: organization.id, courseId: course.id }
    await expect(
      sdk.modifyCourse({
        ...courseScope,
        name: 'Pending change',
        personIds: [admin.id],
      }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'VALIDATION' } })
    expect(valueOf(await sdk.getCourse(courseScope)).name).toBe(course.name)
    expect(
      valueOf(await sdk.listCoursePeople(courseScope)).map(
        (person) => person.id,
      ),
    ).toEqual([student.id])

    await expect(
      sdk.modifyCourse({
        ...courseScope,
        name: 'Edited',
        personIds: [],
      }),
    ).resolves.toMatchObject({ ok: true, value: { name: 'Edited' } })
    expect(valueOf(await sdk.listCoursePeople(courseScope))).toEqual([])
  })

  it('checks enrolments against the directory after a concurrent delete', async () => {
    const { sdk, organization, courseFields, student } = await directory()
    const [deleted, created] = await Promise.all([
      sdk.deletePerson({ personId: student.id }),
      sdk.createCourse({ ...courseFields, personIds: [student.id] }),
    ])
    expect(deleted).toMatchObject({ ok: true })
    expect(created).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })
    expect(
      valueOf(await sdk.listCourses({ organizationId: organization.id })),
    ).toEqual([])
  })
})
