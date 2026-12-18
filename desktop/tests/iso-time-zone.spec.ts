import { expect, test } from '@playwright/test'
import { atSessionTimeInZone, clockTimeInZone } from '../src/renderer/src/api/isoTime'

test('la hora de llegada sigue la zona de la sesión durante el cambio de verano', () => {
  const startsAt = '2026-03-29T01:30:00+01:00'
  expect(clockTimeInZone('2026-03-29T01:15:00Z', 'Europe/Madrid')).toBe('03:15')
  expect(atSessionTimeInZone(startsAt, '03:15', 'Europe/Madrid')).toBe('2026-03-29T01:15:00.000Z')
  expect(atSessionTimeInZone(startsAt, '02:15', 'Europe/Madrid')).toBeNull()
})

test('elige la primera aparición de la hora repetida en otoño', () => {
  const startsAt = '2026-10-25T01:30:00+02:00'
  expect(atSessionTimeInZone(startsAt, '02:15', 'Europe/Madrid')).toBe('2026-10-25T00:15:00.000Z')
  expect(clockTimeInZone('2026-10-25T01:15:00Z', 'Europe/Madrid')).toBe('02:15')
  expect(atSessionTimeInZone(startsAt, '02:15', 'Europe/Madrid', '2026-10-25T01:15:00Z')).toBe(
    '2026-10-25T01:15:00.000Z'
  )
})
