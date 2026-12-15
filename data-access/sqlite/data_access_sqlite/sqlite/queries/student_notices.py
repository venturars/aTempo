CREATE_STUDENT_NOTICES = """
CREATE TABLE IF NOT EXISTS student_notices (
    id TEXT NOT NULL PRIMARY KEY,
    course_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('late', 'absence')),
    date TEXT NOT NULL,
    arrival_time TEXT,
    reason TEXT,
    created_at TEXT NOT NULL,
    CHECK ((kind = 'late') = (arrival_time IS NOT NULL))
)
"""

INSERT_STUDENT_NOTICE = """
INSERT INTO student_notices
    (id, course_id, student_id, kind, date, arrival_time, reason, created_at)
VALUES
    (:id, :course_id, :student_id, :kind, :date, :arrival_time, :reason, :created_at)
ON CONFLICT(id) DO NOTHING
"""

GET_STUDENT_NOTICE = """
SELECT id, course_id, student_id, kind, date, arrival_time, reason, created_at
FROM student_notices
WHERE id = :id
"""

# Primero la clase más reciente y, dentro de cada día, el último aviso recibido.
LIST_STUDENT_NOTICES_BY_COURSE = """
SELECT id, course_id, student_id, kind, date, arrival_time, reason, created_at
FROM student_notices
WHERE course_id = :course_id
ORDER BY date DESC, created_at DESC, rowid DESC
"""

LIST_STUDENT_NOTICES_BY_STUDENT = """
SELECT id, course_id, student_id, kind, date, arrival_time, reason, created_at
FROM student_notices
WHERE student_id = :student_id
ORDER BY date DESC, created_at DESC, rowid DESC
"""
