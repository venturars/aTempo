DO $$
BEGIN
  IF to_regclass('admin_directory_revision') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM admin_directory_revision WHERE singleton) THEN
      RETURN;
    END IF;
  END IF;

  CREATE TABLE IF NOT EXISTS admin_directory_state (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    revision bigint NOT NULL CHECK (revision > 0),
    state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object')
  );
END
$$;
