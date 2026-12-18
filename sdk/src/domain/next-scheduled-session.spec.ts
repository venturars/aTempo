import {
  findNextScheduledSession,
  type ScheduledSessionCandidate,
} from './next-scheduled-session'

describe('findNextScheduledSession', () => {
  it('excludes starts at or before the current minute and breaks ties by id', () => {
    const earliest: ScheduledSessionCandidate = {
      date: '2026-12-12',
      startsAt: '09:01',
      courseName: 'Matemáticas',
      courseId: '00000000-0000-4000-8000-000000000001',
      sessionId: '00000000-0000-4000-8000-000000000004',
    }
    const candidates = [
      {
        ...earliest,
        courseId: '00000000-0000-4000-8000-000000000002',
        sessionId: '00000000-0000-4000-8000-000000000003',
      },
      { ...earliest, sessionId: '00000000-0000-4000-8000-000000000005' },
      { ...earliest, date: '2026-12-11', startsAt: '23:59' },
      { ...earliest, startsAt: '08:59' },
      { ...earliest, startsAt: '09:00' },
      { ...earliest, startsAt: '09:02' },
      { ...earliest, date: '2026-12-13', startsAt: '00:01' },
      earliest,
    ]
    const cutoff = { date: '2026-12-12', time: '09:00' }

    expect(findNextScheduledSession({ ...cutoff, candidates })).toBe(earliest)
    expect(
      findNextScheduledSession({
        ...cutoff,
        candidates: [...candidates].reverse(),
      }),
    ).toBe(earliest)
  })
})
