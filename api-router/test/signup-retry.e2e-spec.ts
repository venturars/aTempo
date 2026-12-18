import { randomUUID } from 'node:crypto'
import { SignupRetry } from '../src/auth/signup-retry'

type Row = {
  emailHash: string
  lease: string
  subject: string | null
  busy: boolean
}

describe('shared signup retry storage', () => {
  const rows = new Map<string, Row>()
  let originalEnvironment: NodeJS.ProcessEnv
  let fetchMock: jest.SpyInstance

  beforeEach(() => {
    originalEnvironment = { ...process.env }
    process.env.API_POSTGRESQL_URL = 'http://store.test'
    process.env.ATEMPO_ADMIN_STATE_TOKEN = 'test-token'
    rows.clear()
    fetchMock = jest
      .spyOn(global, 'fetch')
      .mockImplementation(async (_url, init) => {
        const { operation, key, emailHash, lease, subject } = JSON.parse(
          String(init?.body),
        ) as {
          operation: string
          key: string
          emailHash: string
          lease: string
          subject?: string
        }
        const old = rows.get(key)
        let response: object = {}
        if (operation === 'reserve') {
          if (!old) {
            rows.set(key, { emailHash, lease, subject: null, busy: true })
            response = { reserved: true, subject: null }
          } else if (old.emailHash === emailHash && old.subject && !old.busy) {
            old.busy = true
            old.lease = lease
            response = { reserved: true, subject: old.subject }
          } else response = { reserved: false }
        } else if (operation === 'confirm') {
          const confirmed =
            !!old && old.lease === lease && old.subject === null && !!subject
          if (confirmed && old && subject) old.subject = subject
          response = { confirmed }
        } else if (operation === 'discard') {
          const discarded =
            !!old &&
            old.busy &&
            old.lease === lease &&
            old.emailHash === emailHash &&
            !old.subject
          if (discarded) rows.delete(key)
          response = { discarded }
        } else if (operation === 'release' && old?.lease === lease)
          old.busy = false
        return new Response(JSON.stringify(response), { status: 200 })
      })
  })

  afterEach(() => {
    fetchMock.mockRestore()
    process.env = originalEnvironment
  })

  it('resumes a confirmed account on another instance without creating it twice', async () => {
    const key = randomUUID()
    let creations = 0
    await expect(
      new SignupRetry().register(
        key,
        'a@example.test',
        async ({ onAccountCreated }) => {
          creations++
          await onAccountCreated('auth0|created')
          throw new Error('token exchange failed')
        },
      ),
    ).rejects.toThrow('token exchange failed')
    const subject = await new SignupRetry().register(
      key,
      'a@example.test',
      async ({ confirmedUserId }) => confirmedUserId,
    )
    expect(subject).toBe('auth0|created')
    expect(creations).toBe(1)
  })

  it('blocks concurrent and mismatched-email uses of the same key', async () => {
    const key = randomUUID()
    let release!: () => void
    let entered!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const waiting = new Promise<void>((resolve) => {
      release = resolve
    })
    const first = new SignupRetry().register(
      key,
      'a@example.test',
      async ({ onAccountCreated }) => {
        entered()
        await waiting
        await onAccountCreated('auth0|created')
      },
    )
    await started
    await expect(
      new SignupRetry().register(key, 'a@example.test', async () => undefined),
    ).rejects.toThrow()
    release()
    await first
    await expect(
      new SignupRetry().register(key, 'b@example.test', async () => undefined),
    ).rejects.toThrow()
  })

  it('does not retry creation when the provider result was never confirmed', async () => {
    const key = randomUUID()
    await expect(
      new SignupRetry().register(key, 'a@example.test', async () => {
        throw new Error('outcome unknown')
      }),
    ).rejects.toThrow()
    const callback = jest.fn()
    await expect(
      new SignupRetry().register(key, 'a@example.test', callback),
    ).rejects.toThrow()
    expect(callback).not.toHaveBeenCalled()
  })

  it('blocks retries after a failed discard', async () => {
    const key = randomUUID()
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (url, init) => {
      if (JSON.parse(String(init?.body)).operation === 'discard')
        throw new Error('store unavailable')
      return original(url, init)
    })
    await expect(
      new SignupRetry().register(
        key,
        'a@example.test',
        async ({ onSignupNotCreated }) => {
          await onSignupNotCreated()
        },
      ),
    ).rejects.toThrow()
    const retry = jest.fn()
    await expect(
      new SignupRetry().register(key, 'a@example.test', retry),
    ).rejects.toThrow()
    expect(retry).not.toHaveBeenCalled()
  })

  it('fails closed if the shared store is unavailable', async () => {
    fetchMock.mockRejectedValue(new Error('store unavailable'))
    const callback = jest.fn()
    await expect(
      new SignupRetry().register(randomUUID(), 'a@example.test', callback),
    ).rejects.toThrow()
    expect(callback).not.toHaveBeenCalled()
  })
})
