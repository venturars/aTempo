DO $migration$
DECLARE
  has_legacy_table boolean := to_regclass('admin_directory_state') IS NOT NULL;
BEGIN
  IF has_legacy_table THEN
    -- Wait for any v1 writer already in a transaction before choosing a snapshot.
    LOCK TABLE admin_directory_state IN ACCESS EXCLUSIVE MODE;
  END IF;

  CREATE TABLE IF NOT EXISTS admin_directory_revision (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    revision bigint NOT NULL CHECK (revision >= 0)
  );

  CREATE OR REPLACE FUNCTION admin_directory_record_key(collection text, record jsonb)
  RETURNS text[]
  LANGUAGE sql IMMUTABLE STRICT
  AS $key$
    SELECT CASE collection
      WHEN 'enrollments' THEN ARRAY[record->>'courseId', record->>'personId']
      WHEN 'planningCourseReceipts' THEN ARRAY[
        record->>'organizationId', record->>'actorId', record->>'key'
      ]
      ELSE ARRAY[record->>'id']
    END
  $key$;

  CREATE TABLE IF NOT EXISTS admin_directory_record (
    collection text NOT NULL CHECK (collection IN (
      'organizations', 'people', 'courses', 'enrollments',
      'planningCourses', 'sessions', 'planningCourseReceipts'
    )),
    data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
    record_key text[] GENERATED ALWAYS AS (admin_directory_record_key(collection, data)) STORED,
    PRIMARY KEY (collection, record_key),
    CHECK (array_position(record_key, NULL) IS NULL)
  );

  CREATE INDEX IF NOT EXISTS admin_directory_record_course ON admin_directory_record
    (collection, (data->>'courseId')) WHERE collection IN ('enrollments', 'sessions');
  CREATE INDEX IF NOT EXISTS admin_directory_enrollment_person ON admin_directory_record
    ((data->>'personId')) WHERE collection = 'enrollments';
  CREATE INDEX IF NOT EXISTS admin_directory_planning_students ON admin_directory_record
    USING gin ((data->'studentIds')) WHERE collection = 'planningCourses';

  -- A revision row, even at zero, records that the legacy data was already imported.
  IF has_legacy_table THEN
    WITH imported AS (
      INSERT INTO admin_directory_revision (revision)
      SELECT coalesce((SELECT revision FROM admin_directory_state WHERE singleton), 0)
      ON CONFLICT DO NOTHING
      RETURNING singleton
    )
    INSERT INTO admin_directory_record (collection, data)
    SELECT name, item
    FROM imported
    JOIN admin_directory_state legacy USING (singleton)
    CROSS JOIN (VALUES
      ('organizations'), ('people'), ('courses'), ('enrollments'),
      ('planningCourses'), ('sessions')
    ) AS collections(name)
    CROSS JOIN LATERAL jsonb_array_elements(legacy.state->name) AS items(item);

    -- Legacy HTTP uses the new records. Retire the table before releasing its lock.
    DROP TABLE admin_directory_state;
  ELSE
    INSERT INTO admin_directory_revision (revision) VALUES (0) ON CONFLICT DO NOTHING;
  END IF;
END
$migration$;
