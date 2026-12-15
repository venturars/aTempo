-- Ejecutar después del caso HTTP en la misma base desechable.
-- Pasar -v legacy=/docker-entrypoint-initdb.d/03_admin_directory_state.sql.
-- Pasar -v migration=/docker-entrypoint-initdb.d/04_admin_directory_records.sql.
DO $$
BEGIN
  IF (SELECT revision FROM admin_directory_revision) IS DISTINCT FROM 45::bigint
    OR (SELECT count(*) FROM admin_directory_record WHERE collection = 'sessions')
      <> 26369 THEN
    RAISE EXCEPTION 'Falta el estado del caso HTTP del directorio grande';
  END IF;
  IF to_regclass('admin_directory_state') IS NOT NULL THEN
    RAISE EXCEPTION 'La migración conservó la tabla del directorio v1';
  END IF;
END
$$;

BEGIN;
DELETE FROM admin_directory_record
WHERE collection = 'sessions'
  AND record_key = ARRAY['30000000-0000-4000-8000-000000000001'];
UPDATE admin_directory_revision SET revision = 46;
COMMIT;

BEGIN;
\i :legacy
DO $$
BEGIN
  IF to_regclass('admin_directory_state') IS NOT NULL THEN
    RAISE EXCEPTION '03 volvió a crear la tabla del directorio v1';
  END IF;
END
$$;
\i :migration
COMMIT;

DO $$
BEGIN
  IF to_regclass('admin_directory_state') IS NOT NULL
    OR (SELECT revision FROM admin_directory_revision) IS DISTINCT FROM 46::bigint
    OR (SELECT count(*) FROM admin_directory_record WHERE collection = 'sessions')
      <> 26368
    OR EXISTS (
      SELECT 1 FROM admin_directory_record
      WHERE collection = 'sessions'
        AND record_key = ARRAY['30000000-0000-4000-8000-000000000001']
    ) THEN
    RAISE EXCEPTION 'Reaplicar la migración alteró el estado ya confirmado';
  END IF;
END
$$;
