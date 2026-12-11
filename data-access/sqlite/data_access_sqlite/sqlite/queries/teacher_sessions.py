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
