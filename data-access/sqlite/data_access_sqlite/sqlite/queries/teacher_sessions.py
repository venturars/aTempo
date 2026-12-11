CREATE_TEACHER_SESSIONS = """
CREATE TABLE IF NOT EXISTS teacher_sessions (
    sequence INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    state TEXT NOT NULL,
    revision INTEGER NOT NULL,
    payload TEXT NOT NULL
)
"""

GET_TEACHER_SESSION = """
SELECT revision, payload FROM teacher_sessions WHERE id = :id
"""

GET_FIRST_OPEN_TEACHER_SESSION = """
SELECT revision, payload FROM teacher_sessions
WHERE state = 'open' ORDER BY sequence LIMIT 1
"""

LIST_TEACHER_SESSION_ATTENDANCES = """
WITH student_attendances AS (
    SELECT teacher_sessions.id AS session_id,
           json_extract(teacher_sessions.payload, '$.session.startsAt') AS starts_at,
           json_extract(record.value, '$.checkedInAt') AS checked_in_at,
           json_extract(record.value, '$.status') AS status,
           row_number() OVER (
               PARTITION BY teacher_sessions.id ORDER BY record.key DESC
           ) AS position
    FROM teacher_sessions
    CROSS JOIN json_each(teacher_sessions.payload, '$.records') AS record
    WHERE json_extract(record.value, '$.studentId') = :student_id
)
SELECT session_id, starts_at, checked_in_at, status
FROM student_attendances
WHERE position = 1
"""

INSERT_TEACHER_SESSION = """
INSERT INTO teacher_sessions (id, state, revision, payload)
VALUES (:id, :state, :next_revision, :payload)
ON CONFLICT(id) DO NOTHING
"""

UPDATE_TEACHER_SESSION = """
UPDATE teacher_sessions
SET state = :state, revision = :next_revision, payload = :payload
WHERE id = :id AND revision = :revision
"""
