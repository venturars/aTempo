-- Cargar en una base desechable después de 03 y antes de 04.
WITH organizations(id, name, tax_id, admin_id, admin_email, teacher_id, course_id) AS (
  VALUES
    ('10000000-0000-4000-8000-000000000001', 'Academia histórica', 'B87654321',
      '10000000-0000-4000-8000-000000000002', 'legacy-admin@atempo.test',
      '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000004'),
    ('20000000-0000-4000-8000-000000000001', 'Academia operativa', 'B87654322',
      '20000000-0000-4000-8000-000000000002', 'new-admin@atempo.test',
      '20000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000004')
),
people AS (
  SELECT jsonb_build_object(
    'id', member.id, 'organizationId', organizations.id, 'email', member.email,
    'identificationDocument', member.id, 'firstName', member.first_name,
    'lastName', 'De prueba', 'roles', jsonb_build_array(member.role),
    'invitationStatus', 'accepted', 'birthDate', NULL, 'phone', NULL
  ) AS data
  FROM organizations
  CROSS JOIN LATERAL (VALUES
    (admin_id, admin_email, 'Eva', 'organization_admin'),
    (teacher_id, 'teacher-' || left(organizations.id, 1) || '@atempo.test', 'Juan', 'teacher')
  ) AS member(id, email, first_name, role)
  UNION ALL
  SELECT jsonb_build_object(
    'id', '10000000-0000-4000-8000-000000000005',
    'organizationId', '10000000-0000-4000-8000-000000000001',
    'email', 'legacy-student@atempo.test', 'identificationDocument', '12345678A',
    'firstName', 'Ada', 'lastName', 'De prueba', 'roles', jsonb_build_array('student'),
    'invitationStatus', 'accepted', 'birthDate', NULL, 'phone', NULL
  )
),
sessions AS (
  SELECT jsonb_build_object(
    'id', ('30000000-0000-4000-8000-' || lpad(to_hex(number), 12, '0')),
    'organizationId', '10000000-0000-4000-8000-000000000001',
    'courseId', '10000000-0000-4000-8000-000000000004',
    'date', to_char(date '1900-01-01' + number, 'YYYY-MM-DD'),
    'startsAt', '09:00', 'endsAt', '10:00', 'room', 'Aula ' || repeat('á', 120)
  ) AS data
  FROM generate_series(1, 26000) AS series(number)
)
INSERT INTO admin_directory_state (revision, state)
SELECT 41, jsonb_build_object(
  'version', 1,
  'organizations', (SELECT jsonb_agg(jsonb_build_object(
    'id', id, 'name', name, 'taxId', tax_id
  ) ORDER BY id) FROM organizations),
  'people', (SELECT jsonb_agg(data ORDER BY data->>'id') FROM people),
  'courses', jsonb_build_array(jsonb_build_object(
    'id', '10000000-0000-4000-8000-000000000006',
    'organizationId', '10000000-0000-4000-8000-000000000001', 'name', 'Curso operativo',
    'acronym', 'CO', 'startAt', '2026-01-01Z', 'endAt', '2026-12-31Z',
    'contractAddress', '0x0000000000000000000000000000000000000009'
  )),
  'enrollments', jsonb_build_array(jsonb_build_object(
    'courseId', '10000000-0000-4000-8000-000000000006',
    'personId', '10000000-0000-4000-8000-000000000005'
  )),
  'planningCourses', (SELECT jsonb_agg(jsonb_build_object(
    'id', course_id, 'organizationId', id, 'name', 'Inglés B1',
    'teacherId', teacher_id,
    'studentIds', CASE WHEN left(id, 1) = '1'
      THEN jsonb_build_array('10000000-0000-4000-8000-000000000005') ELSE '[]'::jsonb END
  ) ORDER BY id) FROM organizations),
  'sessions', (SELECT jsonb_agg(data ORDER BY data->>'id') FROM sessions)
);
