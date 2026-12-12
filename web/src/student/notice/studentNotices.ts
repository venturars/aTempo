import { storageKeys } from '../../storageKeys'
import { dateFromKey, dateKey, dateKeyFromOldLabel } from '../studentDate'
import { normalizeEmail } from '../studentExample'

const noticesKey = storageKeys.notices
const noticeDatePattern = /^\d{4}-\d{2}-\d{2}$/
const oldNoticeDayPattern = /^\S+ \d{1,2} \S+$/
const noticeTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export type NoticeKind = 'retraso' | 'ausencia'

export type StudentNotice = {
  email: string
  kind: NoticeKind
  date: string
  // «09:20» en un retraso. Vacío en una ausencia.
  arrival: string
  reason: string
  // Nombre del archivo del justificante. Vacío si no hay.
  attachmentName: string
}

function isNoticeDate(date: string): boolean {
  return noticeDatePattern.test(date) && dateKey(dateFromKey(date)) === date
}

function noticeDate(notice: Record<string, unknown>): string | null {
  if (typeof notice.date === 'string') return isNoticeDate(notice.date) ? notice.date : null
  if (typeof notice.day !== 'string') return null

  const label = notice.day.trim().replace(/\s+/g, ' ')
  if (isNoticeDate(label)) return label
  return oldNoticeDayPattern.test(label) ? dateKeyFromOldLabel(label) : null
}

function readNotice(value: unknown): StudentNotice | null {
  if (typeof value !== 'object' || value === null) return null
  const notice = value as Record<string, unknown>
  const date = noticeDate(notice)
  if (
    date === null ||
    typeof notice.email !== 'string' ||
    (notice.kind !== 'retraso' && notice.kind !== 'ausencia') ||
    typeof notice.arrival !== 'string' ||
    (notice.kind === 'retraso' && !noticeTimePattern.test(notice.arrival)) ||
    (notice.kind === 'ausencia' && notice.arrival !== '') ||
    typeof notice.reason !== 'string' ||
    typeof notice.attachmentName !== 'string'
  ) {
    return null
  }
  return {
    email: notice.email,
    kind: notice.kind,
    date,
    arrival: notice.arrival,
    reason: notice.reason,
    attachmentName: notice.attachmentName
  }
}

function readAllNotices(): { notices: StudentNotice[]; complete: boolean } {
  try {
    const stored = localStorage.getItem(noticesKey)
    if (stored === null) return { notices: [], complete: true }

    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return { notices: [], complete: false }

    const notices = parsed.map(readNotice).filter((notice) => notice !== null)
    return { notices, complete: notices.length === parsed.length }
  } catch {
    return { notices: [], complete: false }
  }
}

export function saveNotice(notice: StudentNotice): boolean {
  const { notices, complete } = readAllNotices()
  if (!complete) return false

  const updated = [...notices, { ...notice, email: normalizeEmail(notice.email) }]
  try {
    localStorage.setItem(noticesKey, JSON.stringify(updated))
    return true
  } catch {
    return false
  }
}

// El aviso más reciente va primero.
export function readNoticesFor(email: string): StudentNotice[] {
  const wanted = normalizeEmail(email)
  const { notices } = readAllNotices()
  return notices.filter((notice) => notice.email === wanted).reverse()
}
