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
WHERE state = 'open'
  AND (:course_id IS NULL OR json_extract(payload, '$.session.courseId') = :course_id)
ORDER BY sequence LIMIT 1
"""

LIST_TEACHER_SESSION_STATES = """
SELECT id, state, json_extract(payload, '$.openedAt') AS opened_at,
       json_extract(payload, '$.closedAt') AS closed_at
FROM teacher_sessions WHERE NOT :open_only OR state = 'open'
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

CREATE_CHECK_IN_RECEIPTS = """
CREATE TABLE IF NOT EXISTS check_in_receipts (
    student_id TEXT NOT NULL,
    attempt_id TEXT NOT NULL,
    session_id TEXT NOT NULL REFERENCES teacher_sessions(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    checked_in_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (student_id, attempt_id)
)
"""

CHECK_IN_RECEIPTS_EXIST = """
SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'check_in_receipts'
"""

GET_CHECK_IN_RECEIPT = """
SELECT receipt.session_id, receipt.status, receipt.checked_in_at, receipt.updated_at,
       json_extract(session.payload, '$.session.startsAt') AS starts_at
FROM check_in_receipts AS receipt
JOIN teacher_sessions AS session ON session.id = receipt.session_id
WHERE receipt.student_id = :student_id AND receipt.attempt_id = :attempt_id
  AND (:session_id IS NULL OR receipt.session_id = :session_id)
"""

INSERT_CHECK_IN_RECEIPT = """
INSERT INTO check_in_receipts
    (student_id, attempt_id, session_id, status, checked_in_at, updated_at)
VALUES (:student_id, :attempt_id, :session_id, :status, :checked_in_at, :updated_at)
ON CONFLICT(student_id, attempt_id) DO NOTHING
"""
