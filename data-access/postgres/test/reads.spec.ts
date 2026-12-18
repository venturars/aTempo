import { ValidationError } from '@atempo/errors'
import { retrieveCourseById } from '../src/courses/retrieve-course-by-id'
import { retrieveAllCourses } from '../src/courses/retrieve-all-courses'
import { retrieveOrganizationById } from '../src/organizations/retrieve-organization-by-id'
import { retrieveAllOrganizations } from '../src/organizations/retrieve-all-organizations'
import { retrievePersonById } from '../src/people/retrieve-person-by-id'
import { retrieveAllPersons } from '../src/people/retrieve-all-persons'
import { retrieveAllRoles } from '../src/roles/retrieve-all-roles'
import { retrieveAllPersonRoles } from '../src/roles/retrieve-all-person-roles'
import { retrieveAllPersonCourses } from '../src/enrollment/retrieve-all-person-courses'
import {
  COURSE_ID,
  emptyResult,
  mockDriver,
  OTHER_ID,
  ORG_ID,
  PERSON_ID,
  resetDriver,
  rowsResult,
  validCourse,
  validOrganization,
  validPerson,
  validPersonCourse,
  validPersonRole,
} from './helpers'

describe('lecturas', () => {
  afterEach(() => {
    resetDriver()
  })

  it('does not query when the person id is not a uuid', async () => {
    const calls = mockDriver()
    await expect(retrievePersonById({ id: 'no-es-uuid' })).rejects.toThrow(
      'person.id debe ser un uuid',
    )
    expect(calls).toHaveLength(0)
  })

  it('returns null when the person does not exist', async () => {
    const calls = mockDriver(async () => emptyResult())
    await expect(retrievePersonById({ id: PERSON_ID })).resolves.toEqual({
      person: null,
    })
    expect(calls).toHaveLength(1)
  })

  it('returns a person after assert', async () => {
    mockDriver(async () => rowsResult([validPerson]))
    await expect(retrievePersonById({ id: PERSON_ID })).resolves.toEqual({
      person: validPerson,
    })
  })

  it('returns a person whose first_name is empty', async () => {
    const row = { ...validPerson, first_name: '' }
    mockDriver(async () => rowsResult([row]))
    await expect(retrievePersonById({ id: PERSON_ID })).resolves.toEqual({
      person: row,
    })
  })

  it('lists rows whose labels are empty strings', async () => {
    mockDriver(async (sql) => {
      if (sql.includes('FROM person')) {
        return rowsResult([{ ...validPerson, last_name: '' }])
      }
      if (sql.includes('FROM organization')) {
        return rowsResult([{ ...validOrganization, name: '' }])
      }
      if (sql.includes('FROM course')) {
        return rowsResult([{ ...validCourse, name: '', acronym: '' }])
      }
      return emptyResult()
    })
    await expect(retrieveAllPersons()).resolves.toEqual({
      persons: [{ ...validPerson, last_name: '' }],
    })
    await expect(retrieveAllOrganizations()).resolves.toEqual({
      organizations: [{ ...validOrganization, name: '' }],
    })
    await expect(retrieveAllCourses()).resolves.toEqual({
      courses: [{ ...validCourse, name: '', acronym: '' }],
    })
  })

  it('lists persons', async () => {
    mockDriver(async () => rowsResult([validPerson]))
    await expect(retrieveAllPersons()).resolves.toEqual({
      persons: [validPerson],
    })
  })

  it('projects course timestamps as UTC ISO and birth_date as a calendar date', async () => {
    const calls = mockDriver(async () => emptyResult())
    await retrieveAllCourses()
    await retrieveAllPersons()
    expect(calls[0].sql).toContain('YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    expect(calls[1].sql).toContain("to_char(birth_date, 'YYYY-MM-DD')")
  })

  it('lists organizations, courses and roles', async () => {
    mockDriver(async (sql) => {
      if (sql.includes('FROM organization')) {
        return rowsResult([validOrganization])
      }
      if (sql.includes('FROM course')) {
        return rowsResult([validCourse])
      }
      if (sql.includes('FROM role')) {
        return rowsResult([{ name: 'student' }])
      }
      return emptyResult()
    })

    await expect(retrieveAllOrganizations()).resolves.toEqual({
      organizations: [validOrganization],
    })
    await expect(retrieveOrganizationById({ id: ORG_ID })).resolves.toEqual({
      organization: validOrganization,
    })
    await expect(retrieveAllCourses()).resolves.toEqual({
      courses: [validCourse],
    })
    await expect(retrieveCourseById({ id: COURSE_ID })).resolves.toEqual({
      course: validCourse,
    })
    await expect(retrieveAllRoles()).resolves.toEqual({
      roles: [{ name: 'student' }],
    })
  })

  it('lists every person_role row without filter', async () => {
    const rows = [
      { person_id: PERSON_ID, role: 'teacher' },
      { person_id: OTHER_ID, role: 'student' },
    ]
    const calls = mockDriver(async (sql) => {
      if (sql.includes('FROM person_role')) {
        return rowsResult(rows)
      }
      if (sql.includes('FROM person_course')) {
        return emptyResult()
      }
      if (sql.includes('FROM person')) {
        throw new Error('la lectura de person_role no debe leer person')
      }
      return emptyResult()
    })

    await expect(retrieveAllPersonRoles()).resolves.toEqual({
      personRoles: rows,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].sql).toContain('FROM person_role')
    expect(calls[0].sql).not.toContain('WHERE')
    expect(calls[0].params).toEqual([])
  })

  it('lists every person_course row without filter', async () => {
    const rows = [
      { person_id: PERSON_ID, course_id: COURSE_ID },
      { person_id: OTHER_ID, course_id: COURSE_ID },
    ]
    const calls = mockDriver(async (sql) => {
      if (sql.includes('FROM person_role')) {
        return emptyResult()
      }
      if (sql.includes('FROM person_course')) {
        return rowsResult(rows)
      }
      if (sql.includes('FROM person')) {
        throw new Error('la lectura de person_course no debe leer person')
      }
      return emptyResult()
    })

    await expect(retrieveAllPersonCourses()).resolves.toEqual({
      personCourses: rows,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].sql).toContain('FROM person_course')
    expect(calls[0].sql).not.toContain('WHERE')
    expect(calls[0].params).toEqual([])
  })

  it('returns empty lists when the junction tables have no rows', async () => {
    mockDriver(async () => emptyResult())

    await expect(retrieveAllPersonRoles()).resolves.toEqual({
      personRoles: [],
    })
    await expect(retrieveAllPersonCourses()).resolves.toEqual({
      personCourses: [],
    })
  })

  it('lowercases the uuids of person_role and person_course rows', async () => {
    mockDriver(async (sql) => {
      if (sql.includes('FROM person_role')) {
        return rowsResult([
          { person_id: PERSON_ID.toUpperCase(), role: 'teacher' },
        ])
      }
      if (sql.includes('FROM person_course')) {
        return rowsResult([
          {
            person_id: PERSON_ID.toUpperCase(),
            course_id: COURSE_ID.toUpperCase(),
          },
        ])
      }
      return emptyResult()
    })

    await expect(retrieveAllPersonRoles()).resolves.toEqual({
      personRoles: [validPersonRole],
    })
    await expect(retrieveAllPersonCourses()).resolves.toEqual({
      personCourses: [validPersonCourse],
    })
  })

  it('rejects a person_role row whose person_id is not a uuid', async () => {
    mockDriver(async (sql) => {
      if (sql.includes('FROM person_role')) {
        return rowsResult([
          validPersonRole,
          { person_id: 'no-es-uuid', role: 'student' },
        ])
      }
      return emptyResult()
    })

    await expect(retrieveAllPersonRoles()).rejects.toBeInstanceOf(
      ValidationError,
    )
    await expect(retrieveAllPersonRoles()).rejects.toMatchObject({
      id: 'person_role.person_id.uuid',
      kind: 'VALIDATION',
    })
  })

  it('rejects a person_course row whose course_id is not a uuid', async () => {
    mockDriver(async (sql) => {
      if (sql.includes('FROM person_course')) {
        return rowsResult([
          validPersonCourse,
          { person_id: PERSON_ID, course_id: 'no-es-uuid' },
        ])
      }
      return emptyResult()
    })

    await expect(retrieveAllPersonCourses()).rejects.toBeInstanceOf(
      ValidationError,
    )
    await expect(retrieveAllPersonCourses()).rejects.toMatchObject({
      id: 'person_course.course_id.uuid',
      kind: 'VALIDATION',
    })
  })
})
