import { normalizeEmail, parseEmail } from './email'

describe('normalizeEmail', () => {
  it('trims spaces and lowercases the email', () => {
    expect(normalizeEmail('  Ana.Lopez@Clase.TEST ')).toBe(
      'ana.lopez@clase.test',
    )
  })

  it('normalizes without validating the format', () => {
    expect(normalizeEmail('  NO-ES-UN-CORREO  ')).toBe('no-es-un-correo')
  })
})

describe('parseEmail', () => {
  it('returns the normalized email when the format is valid', () => {
    expect(parseEmail('  Ana@Clase.test ')).toEqual({
      ok: true,
      value: 'ana@clase.test',
    })
  })

  it('rejects an invalid format after normalizing', () => {
    const result = parseEmail('  NO-ES-UN-CORREO  ')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION')
      expect(result.error.message).toBe('Escribe un correo válido.')
    }
  })

  it('rejects an empty email', () => {
    const result = parseEmail('   ')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.message).toBe('El correo es obligatorio.')
    }
  })
})
