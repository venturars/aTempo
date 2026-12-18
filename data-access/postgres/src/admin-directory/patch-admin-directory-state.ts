import { withTransaction, type PostgresQuery } from '../postgres/pool'
import {
  reserveDirectoryRevision,
  type AdminDirectoryChanges,
} from './directory-records'

export type PatchAdminDirectoryState = {
  revision: number
  changes: AdminDirectoryChanges
}

async function deleteByKey(
  query: PostgresQuery,
  keys: AdminDirectoryChanges['deletes'],
) {
  if (!keys) return

  await query(
    `
    WITH deleted_keys AS (
      SELECT collection, CASE WHEN collection = 'enrollments'
        THEN admin_directory_record_key(collection, item)
        ELSE ARRAY[item #>> '{}']
      END AS record_key
      FROM jsonb_each($1::jsonb) AS collections(collection, keys)
      CROSS JOIN LATERAL jsonb_array_elements(keys) AS items(item)
    )
    DELETE FROM admin_directory_record AS record USING deleted_keys
    WHERE record.collection = deleted_keys.collection
      AND record.record_key = deleted_keys.record_key
      AND record.collection <> 'planningCourseReceipts'
  `,
    [JSON.stringify(keys)],
  )
}

async function deleteChildren(
  query: PostgresQuery,
  parents: AdminDirectoryChanges['deleteByParent'],
) {
  if (!parents) return

  await query(
    `
    DELETE FROM admin_directory_record
    WHERE (collection = 'enrollments' AND (
        data->>'courseId' IN (SELECT jsonb_array_elements_text($1::jsonb->'enrollmentsByCourse'))
        OR data->>'personId' IN (SELECT jsonb_array_elements_text($1::jsonb->'enrollmentsByPerson'))
      )) OR (collection = 'sessions' AND
        data->>'courseId' IN (SELECT jsonb_array_elements_text($1::jsonb->'sessionsByCourse'))
      )
  `,
    [JSON.stringify(parents)],
  )
  if (!parents.planningStudents?.length) return

  await query(
    `
    WITH removed_students AS (
      SELECT "organizationId" AS organization_id, array_agg("personId") AS ids
      FROM jsonb_to_recordset($1::jsonb) AS student("organizationId" text, "personId" text)
      GROUP BY "organizationId"
    )
    UPDATE admin_directory_record AS record
    SET data = record.data || jsonb_build_object(
      'studentIds', (record.data->'studentIds') - removed_students.ids,
      'version', coalesce((record.data->>'version')::bigint, 1) + 1
    )
    FROM removed_students
    WHERE record.collection = 'planningCourses'
      AND record.data->>'organizationId' = removed_students.organization_id
      AND (record.data->'studentIds') ?| removed_students.ids
  `,
    [JSON.stringify(parents.planningStudents)],
  )
}

async function upsertRecords(
  query: PostgresQuery,
  changes: AdminDirectoryChanges,
) {
  if (!changes.upserts && !changes.sessionBatch) return

  await query(
    `
    INSERT INTO admin_directory_record AS current (collection, data)
    SELECT collection, item
    FROM jsonb_each($1::jsonb) AS collections(collection, records)
    CROSS JOIN LATERAL jsonb_array_elements(records) AS items(item)
    UNION ALL
    SELECT 'sessions', ($2::jsonb - 'sessions') || session
    FROM jsonb_array_elements($2::jsonb->'sessions') AS sessions(session)
    ON CONFLICT (collection, record_key) DO UPDATE SET data = excluded.data
    WHERE current.collection <> 'planningCourseReceipts'
      AND current.data IS DISTINCT FROM excluded.data
  `,
    [
      JSON.stringify(changes.upserts ?? {}),
      changes.sessionBatch ? JSON.stringify(changes.sessionBatch) : null,
    ],
  )
}

export async function patchAdminDirectoryState(
  input: PatchAdminDirectoryState,
): Promise<boolean> {
  return withTransaction(async (query) => {
    if (!(await reserveDirectoryRevision(query, input.revision))) return false

    await deleteByKey(query, input.changes.deletes)
    await deleteChildren(query, input.changes.deleteByParent)
    await upsertRecords(query, input.changes)
    return true
  })
}
