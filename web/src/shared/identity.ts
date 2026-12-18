// Parte local, una @ y un dominio con al menos un punto que acaba en dos letras o más.
const emailShape = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/

// El mismo patrón para el login, el alta de la organización e Invitar persona.
export function isValidEmail(value: string): boolean {
  const email = value.trim()
  return emailShape.test(email) && !email.includes('..')
}

// CIF, NIF, NIE o pasaporte: b-12.345.678 y B12345678 son el mismo documento.
export function normalizeDocument(value: string): string {
  return value.trim().replace(/[\s.-]/g, '').toUpperCase()
}

export function isValidDocument(normalized: string): boolean {
  return /^[A-Z0-9]{5,20}$/.test(normalized)
}
