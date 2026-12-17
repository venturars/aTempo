import { expect, test } from '@playwright/test'
import { getNextScheduledSession } from '../src/renderer/src/student/next-class/studentScheduledSessionApi'

const session = {
  session_id: 'a4d126f3-52e2-44d9-a876-8a2728886d22',
  date: '2027-09-07',
  starts_at: '21:05',
  course_name: 'Taller de datos'
}

function reply(body: unknown): void {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { api: { router: { request: async () => ({ status: 200, body }) } } }
  })
}

test.afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window')
})

test('reads the next session returned by the router', async () => {
  reply({ session, open_sessions: [session] })
  await expect(getNextScheduledSession()).resolves.toEqual({
    kind: 'ready',
    session: { date: session.date, startsAt: session.starts_at, courseName: session.course_name }
  })
})

test('shows the empty state when only open sessions remain', async () => {
  reply({ session: null, open_sessions: [session] })
  await expect(getNextScheduledSession()).resolves.toEqual({ kind: 'ready', session: null })
})
