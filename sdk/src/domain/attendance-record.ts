export type AttendanceStatus = 'pending' | 'present' | 'late' | 'absent'

export type ClassStudent = {
  readonly studentId: string
  readonly name: string
  readonly email: string
}

export type AttendanceRecord = {
  readonly studentId: string
  readonly name: string
  readonly status: AttendanceStatus
  readonly checkedInAt: string | null
  readonly updatedBy: string | null
  readonly updatedAt: string | null
  readonly reason: string | null
}

export function createPendingRecord(student: ClassStudent): AttendanceRecord {
  return {
    studentId: student.studentId,
    name: student.name,
    status: 'pending',
    checkedInAt: null,
    updatedBy: null,
    updatedAt: null,
    reason: null,
  }
}
