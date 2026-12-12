import type { PostgresQuery } from '../postgres/pool'

export type AdminDirectoryChanges = {
  upserts?: Record<string, unknown[]>
  deletes?: Record<string, string[] | { courseId: string; personId: string }[]>
  deleteByParent?: {
    enrollmentsByCourse?: string[]
    enrollmentsByPerson?: string[]
    sessionsByCourse?: string[]
    planningStudents?: { organizationId: string; personId: string }[]
  }
  sessionBatch?: {
    courseId: string
    organizationId: string
    startsAt: string
    endsAt: string
    room: string
    version?: number
    sessions: { id: string; date: string }[]
  }
}

export async function reserveDirectoryRevision(
  query: PostgresQuery,
  revision: number,
): Promise<boolean> {
  const result = await query(
    'UPDATE admin_directory_revision SET revision = revision + 1 WHERE singleton AND revision = $1',
    [revision],
  )
  return result.rowCount === 1
}
