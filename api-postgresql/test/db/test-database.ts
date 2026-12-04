import { Pool } from 'pg'

// Base desechable: el servicio postgres-test-db de docker-compose.yml.
// Nunca se usa DATABASE_URL, para no borrar la base de desarrollo.
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgres://atempo:atempo@postgres-test-db:5432/atempo'

export function useTestDatabase(): Pool {
  process.env.DATABASE_URL = TEST_DATABASE_URL
  return new Pool({ connectionString: TEST_DATABASE_URL })
}

export async function emptyTables(database: Pool): Promise<void> {
  await database.query(
    'TRUNCATE person_course, person_role, course, person, organization',
  )
}

export async function insertOrganization(database: Pool): Promise<string> {
  const result = await database.query<{ id: string }>(
    `INSERT INTO organization (name, tax_id)
VALUES ('Academia de prueba', 'B00000001')
RETURNING id`,
  )
  return result.rows[0]!.id
}

export async function insertCourse(
  database: Pool,
  organizationId: string,
): Promise<string> {
  const result = await database.query<{ id: string }>(
    `INSERT INTO course (organization_id, name, acronym, start_at, end_at, contract_address)
VALUES ($1, 'Curso de prueba', 'CP', '2026-01-01Z', '2026-06-30Z',
  '0x0000000000000000000000000000000000000009')
RETURNING id`,
    [organizationId],
  )
  return result.rows[0]!.id
}

/**
 * Inserta una persona con ese rol, o sin ninguno. Con `key` el documento y el
 * email llevan ese identificador y se pueden crear varias personas con el
 * mismo rol.
 */
export async function insertPerson(
  database: Pool,
  role: 'organization_admin' | 'teacher' | 'student' | null,
  key?: string,
): Promise<string> {
  const suffix = key ?? role ?? 'sin-rol'
  const result = await database.query<{ id: string }>(
    `INSERT INTO person (identification_document, email, first_name, last_name, birth_date, phone)
VALUES ($1, $2, 'Ada', 'De Prueba', '2000-01-15', NULL)
RETURNING id`,
    [`DOC-${suffix}`, `${suffix}@atempo.test`],
  )
  const personId = result.rows[0]!.id
  if (role !== null) {
    await database.query(
      'INSERT INTO person_role (person_id, role) VALUES ($1, $2)',
      [personId, role],
    )
  }
  return personId
}

export async function enrollNewStudent(
  database: Pool,
  courseId: string,
): Promise<void> {
  const personId = await insertPerson(database, 'student')
  await database.query(
    'INSERT INTO person_course (person_id, course_id) VALUES ($1, $2)',
    [personId, courseId],
  )
}

export async function countRows(
  database: Pool,
  table: 'course' | 'organization' | 'person' | 'person_course' | 'person_role',
): Promise<number> {
  const result = await database.query<{ total: string }>(
    `SELECT count(*) AS total FROM ${table}`,
  )
  return Number(result.rows[0]!.total)
}
