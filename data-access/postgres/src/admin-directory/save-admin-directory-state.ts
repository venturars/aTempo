import { withTransaction } from '../postgres/pool'
import { reserveDirectoryRevision } from './directory-records'

export type SaveAdminDirectoryState = {
  revision: number
  state: Record<string, unknown>
}

export async function saveAdminDirectoryState(
  input: SaveAdminDirectoryState,
): Promise<boolean> {
  return withTransaction(async (query) => {
    if (!(await reserveDirectoryRevision(query, input.revision))) return false

    await query(
      `
      WITH desired AS MATERIALIZED (
        SELECT collection, admin_directory_record_key(collection, item) AS record_key,
          CASE WHEN collection IN ('planningCourses', 'sessions') THEN item - 'version' ELSE item END AS data
        FROM jsonb_each($1::jsonb - 'version') AS collections(collection, records)
        CROSS JOIN LATERAL jsonb_array_elements(records) AS items(item)
      ), removed AS (
        DELETE FROM admin_directory_record AS current
        WHERE current.collection <> 'planningCourseReceipts'
          AND NOT EXISTS (
            SELECT 1 FROM desired
            WHERE desired.collection = current.collection AND desired.record_key = current.record_key
          )
      )
      INSERT INTO admin_directory_record AS current (collection, data)
      SELECT collection, CASE WHEN collection IN ('planningCourses', 'sessions') THEN
        data || '{"version":1}'::jsonb ELSE data END
      FROM desired
      ON CONFLICT (collection, record_key) DO UPDATE SET data =
        CASE WHEN current.collection IN ('planningCourses', 'sessions') THEN
          (excluded.data - 'version') || jsonb_build_object(
            'version', coalesce((current.data->>'version')::bigint, 1) + 1
          )
        ELSE excluded.data END
      WHERE CASE WHEN current.collection IN ('planningCourses', 'sessions') THEN
        (current.data - 'version') IS DISTINCT FROM (excluded.data - 'version')
      ELSE current.data IS DISTINCT FROM excluded.data END
    `,
      [JSON.stringify(input.state)],
    )
    return true
  })
}
