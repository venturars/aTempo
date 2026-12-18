// La demo de Electron usa un código que cambia cada 30 segundos.
//
//   periodo = floor(Date.now() / 30000)
//   código  = FNV-1a de «ATEMPO-CLASE-1109:<periodo>», módulo 1000000, con 6 cifras
//   QR      = <sitio del alumno>/student/check-in?code=ATEMPO-CLASE-1109-<código>
//
// Debajo del QR se ven las 6 cifras, para quien prefiera escribirlas.
// En el modo conectado el QR incluye el UUID y el router valida el código de esa sesión.

// FNV-1a de 32 bits. Los textos son ASCII, así que cada carácter es un byte.
function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export function codeForPeriod(classId: string, period: number): string {
  return String(fnv1a(`${classId}:${period}`) % 1000000).padStart(6, '0')
}

export function isScheduledSessionId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  )
}

export type CheckInTarget = { code: string; sessionId?: string }

// La cámara puede entregar la URL del QR. El código manual carece de destino explícito.
export function readCheckInTarget(payload: string, sessionId?: string): CheckInTarget {
  const code = payload.trim()
  if (!/^https?:\/\//i.test(code)) return { code, sessionId }
  try {
    const url = new URL(code)
    const codes = url.searchParams.getAll('code')
    const sessions = url.searchParams.getAll('session_id')
    if (url.pathname !== '/student/check-in' || codes.length !== 1 || sessions.length > 1) {
      return { code: '', sessionId: '' }
    }
    return { code: codes[0], sessionId: sessions[0] ?? sessionId }
  } catch {
    return { code: '', sessionId: '' }
  }
}

export function codeForTarget(target: CheckInTarget, demoClassId: string): string | null {
  const { code, sessionId } = target
  if (sessionId !== undefined && !isScheduledSessionId(sessionId)) return null
  const demoPrefix = `${demoClassId}-`
  const digits =
    sessionId === undefined && code.toUpperCase().startsWith(demoPrefix)
      ? code.slice(demoPrefix.length)
      : code
  return /^\d{6}$/.test(digits) ? digits : null
}
