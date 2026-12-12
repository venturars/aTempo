import { query } from '../postgres/pool'

export type StoredAdminDirectory = {
  revision: number
  state: Record<string, unknown> | null
}

export async function retrieveAdminDirectoryState(
  extended = false,
): Promise<StoredAdminDirectory> {
  const { rows } = await query<{
    revision: string
    state: StoredAdminDirectory['state']
  }>(
    `
    WITH collections AS (
      SELECT collection, jsonb_agg(
        CASE
          WHEN NOT $1::boolean AND collection IN ('planningCourses', 'sessions') THEN data - 'version'
          WHEN collection = 'planningCourses' THEN jsonb_build_object('version', 1) || data
          ELSE data
        END
        ORDER BY record_key
      ) AS records
      FROM admin_directory_record
      WHERE $1::boolean OR collection <> 'planningCourseReceipts'
      GROUP BY collection
    )
    SELECT revision, CASE WHEN revision > 0 THEN
      jsonb_build_object(
        'version', CASE WHEN $1::boolean THEN 2 ELSE 1 END,
        'organizations', '[]'::jsonb,
        'people', '[]'::jsonb,
        'courses', '[]'::jsonb,
        'enrollments', '[]'::jsonb,
        'planningCourses', '[]'::jsonb,
        'sessions', '[]'::jsonb
      )
      || CASE WHEN $1::boolean THEN '{"planningCourseReceipts":[]}'::jsonb ELSE '{}'::jsonb END
      || coalesce((SELECT jsonb_object_agg(collection, records) FROM collections), '{}'::jsonb)
    END AS state
    FROM admin_directory_revision WHERE singleton
  `,
    [extended],
  )
  const row = rows[0]
  return row
    ? { revision: Number(row.revision), state: row.state }
    : { revision: 0, state: null }
}
