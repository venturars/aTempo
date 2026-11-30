import type { CourseRecord } from '../course/course.repository'
import type { OrganizationRecord } from '../organization/organization.repository'
import type { PersonCourseRecord } from '../person-course/person-course.repository'
import type { PersonRoleRecord } from '../person-role/person-role.repository'
import type { PersonRecord } from '../person/person.repository'

/** Datos de prueba cuando no hay conexión PostgreSQL configurada. */
export const POSTGRES_MOCK_PERSONS: PersonRecord[] = [
  {
    id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    identification_document: 'string',
    email: 'string',
    first_name: 'string',
    last_name: 'string',
    birth_date: '2026-11-18',
    phone: 'string',
  },
]

export const POSTGRES_MOCK_COURSES: CourseRecord[] = [
  {
    id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    organization_id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    name: 'string',
    acronym: 'string',
    start_at: '2026-09-01T08:00:00.000Z',
    end_at: '2027-06-30T17:00:00.000Z',
    contract_address: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
  },
]

// Organización de ejemplo para probar GET /organization sin PostgreSQL.
export const POSTGRES_MOCK_ORGANIZATIONS: OrganizationRecord[] = [
  {
    id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    name: 'Academia Horizonte',
    tax_id: 'B12345678',
  },
]

export const POSTGRES_MOCK_PERSON_ROLES: PersonRoleRecord[] = [
  {
    person_id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    role: 'teacher',
  },
]

// La relación de ejemplo permite probar GET y DELETE /person-course sin PostgreSQL.
export const POSTGRES_MOCK_PERSON_COURSES: PersonCourseRecord[] = [
  {
    person_id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    course_id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  },
]
