export type NoticeKind = 'late' | 'absence'

export type NoticeSubmission = {
  id: string
  kind: NoticeKind
  date: string
  arrivalTime: string | null
  reason: string | null
}

export type SubmitNoticeResult = 'saved' | 'signed-out' | 'not-enrolled' | 'date-past' | 'error'

function rejection(body: unknown): SubmitNoticeResult {
  const code = typeof body === 'object' && body !== null && 'code' in body ? body.code : null
  if (code === 'STUDENT_NOT_ENROLLED') return 'not-enrolled'
  if (code === 'NOTICE_DATE_PAST') return 'date-past'
  return 'error'
}

// Solo 200 y 201 dicen que el servidor tiene el aviso guardado.
export async function submitStudentNotice({
  id,
  kind,
  date,
  arrivalTime,
  reason
}: NoticeSubmission): Promise<SubmitNoticeResult> {
  try {
    const response = await window.api.router.request({
      method: 'POST',
      path: '/students/me/notices',
      body: {
        id,
        kind,
        date,
        arrivalTime: arrivalTime ?? undefined,
        reason: reason ?? undefined
      }
    })
    if (response.kind === 'no-response') return 'error'
    if (response.status === 200 || response.status === 201) return 'saved'
    if (response.status === 401) return 'signed-out'
    return rejection(response.body)
  } catch {
    return 'error'
  }
}
