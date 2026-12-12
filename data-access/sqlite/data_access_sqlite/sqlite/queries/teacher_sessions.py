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
SELECT status, checked_in_at, updated_at FROM check_in_receipts
WHERE student_id = :student_id AND attempt_id = :attempt_id
  AND (:session_id IS NULL OR session_id = :session_id)
"""

INSERT_CHECK_IN_RECEIPT = """
INSERT INTO check_in_receipts
    (student_id, attempt_id, session_id, status, checked_in_at, updated_at)
VALUES (:student_id, :attempt_id, :session_id, :status, :checked_in_at, :updated_at)
ON CONFLICT(student_id, attempt_id) DO NOTHING
"""
