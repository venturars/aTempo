import { parseDateOnly } from './scalars'

describe('parseDateOnly', () => {
  it.each(['2026-13-45', '2026-02-30', '2027-02-29', '2026-00-10', '2026-04-31'])(
    'rejects the date that does not exist %s',
    (value) => {
      const result = parseDateOnly(value)

      expect(result.ok).toBe(false)
    },
  )

  it.each(['2026-09-14', '2028-02-29', '2026-12-31'])(
    'accepts the real date %s',
    (value) => {
      const result = parseDateOnly(value)

      expect(result.ok).toBe(true)
    },
  )

  it('rejects a text that is not YYYY-MM-DD', () => {
    expect(parseDateOnly('ayer').ok).toBe(false)
  })
})
