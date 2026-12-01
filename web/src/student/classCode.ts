// El QR que enseña el profesor cambia cada 30 segundos, como Google Authenticator.
// La app del profesor usa la misma regla, y las dos tienen que dar el mismo código:
//
//   periodo = floor(Date.now() / 30000)
//   código  = FNV-1a de «ATEMPO-CLASE-1109:<periodo>», módulo 1000000, con 6 cifras
//   QR      = <sitio del alumno>/student/check-in?code=ATEMPO-CLASE-1109-<código>
//
// Debajo del QR se ven las 6 cifras, para quien prefiera escribirlas.
// Quien decide si un código vale es el servidor (POST /check-ins), con esta misma regla.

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

// Saca las 6 cifras de lo que llegue: el enlace del QR, el texto «ATEMPO-CLASE-1109-123456»
// o las cifras escritas a mano. Si no hay 6 cifras de esta clase, devuelve null.
export function readClassCode(payload: string, classId: string): string | null {
  let value = payload.trim()
  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).searchParams.get('code') ?? ''
    } catch {
      return null
    }
  }
  const prefix = `${classId}-`
  if (value.toUpperCase().startsWith(prefix)) value = value.slice(prefix.length)
  return /^\d{6}$/.test(value) ? value : null
}
