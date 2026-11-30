import { Pool } from 'pg'

// Base desechable: el servicio postgres-test-db de docker-compose.yml.
// Nunca se usa DATABASE_URL, para no borrar la base de desarrollo.
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgres://atempo:atempo@postgres-test-db:5432/atempo'

export function useTestDatabase(): Pool {
  process.env.DATABASE_URL = TEST_DATABASE_URL
  delete process.env.POSTGRES_MOCK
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

export async function enrollNewStudent(
  database: Pool,
  courseId: string,
): Promise<void> {
  const result = await database.query<{ id: string }>(
    `INSERT INTO person (identification_document, email, first_name, last_name)
VALUES ('00000000T', 'alumno@atempo.test', 'Alumno', 'De Prueba')
RETURNING id`,
  )
  const personId = result.rows[0]!.id
  await database.query(
    `INSERT INTO person_role (person_id, role) VALUES ($1, 'student')`,
    [personId],
  )
  await database.query(
    'INSERT INTO person_course (person_id, course_id) VALUES ($1, $2)',
    [personId, courseId],
  )
}

export async function countRows(
  database: Pool,
  table: 'course' | 'person_course',
): Promise<number> {
  const result = await database.query<{ total: string }>(
    `SELECT count(*) AS total FROM ${table}`,
  )
  return Number(result.rows[0]!.total)
}
