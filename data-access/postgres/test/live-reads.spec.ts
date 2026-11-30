import { retrieveAllPersonCourses } from '../src/enrollment/retrieve-all-person-courses'
import { closePool, query } from '../src/postgres/pool'
import { retrieveAllPersonRoles } from '../src/roles/retrieve-all-person-roles'

// Sin DATABASE_URL el bloque se salta: esta prueba necesita PostgreSQL real.
const describeWithDatabase = process.env.DATABASE_URL ? describe : describe.skip

async function countRows(
  table: 'person_role' | 'person_course',
): Promise<number> {
  const result = await query<{ total: string }>(
    `SELECT count(*) AS total FROM ${table}`,
  )
  return Number(result.rows[0].total)
}

describeWithDatabase('lecturas contra PostgreSQL real', () => {
  afterAll(async () => {
    await closePool()
  })

  it('retrieveAllPersonRoles devuelve tantas filas como person_role', async () => {
    const { personRoles } = await retrieveAllPersonRoles()

    expect(personRoles).toHaveLength(await countRows('person_role'))
  })

  it('retrieveAllPersonCourses devuelve tantas filas como person_course', async () => {
    const { personCourses } = await retrieveAllPersonCourses()

    expect(personCourses).toHaveLength(await countRows('person_course'))
  })
})
