import { randomUUID } from 'node:crypto'
import { INestApplication } from '@nestjs/common'
import { Pool } from 'pg'
import request from 'supertest'
import { App } from 'supertest/types'
import { startApp } from './test-app'
import { useTestDatabase } from './test-database'

const path = '/internal/signup-attempt'
const token = 'signup-attempt-test'
const headers = { Authorization: `Bearer ${token}` }

describe('Signup attempts in PostgreSQL', () => {
  let db: Pool
  let app: INestApplication<App>
  let oldToken: string | undefined

  beforeAll(async () => {
    db = useTestDatabase()
    oldToken = process.env.ATEMPO_ADMIN_STATE_TOKEN
    process.env.ATEMPO_ADMIN_STATE_TOKEN = token
    await db.query('TRUNCATE signup_attempt')
    await db.query(
      `INSERT INTO signup_attempt (key, email_hash, lease, lease_until, expires_at)
       VALUES ($1, $2, $3, now(), now() - interval '1 minute')`,
      ['f'.repeat(64), 'e'.repeat(64), randomUUID()],
    )
    app = await startApp()
  })

  afterAll(async () => {
    await app?.close()
    await db.query('TRUNCATE signup_attempt')
    await db.end()
    if (oldToken === undefined) delete process.env.ATEMPO_ADMIN_STATE_TOKEN
    else process.env.ATEMPO_ADMIN_STATE_TOKEN = oldToken
  })

  it('cleans expired rows on startup', async () => {
    let remaining = 1
    for (let attempt = 0; attempt < 20 && remaining; attempt++) {
      const rows = await db.query(
        'SELECT key FROM signup_attempt WHERE key = $1',
        ['f'.repeat(64)],
      )
      remaining = rows.rowCount ?? 0
      if (remaining) await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect(remaining).toBe(0)
  })

  it('periodically deletes expired records while leaving active records without signup traffic', async () => {
    const expired = 'd'.repeat(64)
    const active = 'c'.repeat(64)
    await db.query(
      `INSERT INTO signup_attempt (key, email_hash, lease, lease_until, expires_at)
       VALUES ($1, $3, $4, now(), now() - interval '1 minute'),
              ($2, $3, $5, now(), now() + interval '10 minutes')`,
      [expired, active, 'e'.repeat(64), randomUUID(), randomUUID()],
    )
    await new Promise((resolve) => setTimeout(resolve, 65_000))
    const result = await db.query(
      'SELECT key FROM signup_attempt WHERE key = ANY($1::text[])',
      [[expired, active]],
    )
    expect(result.rows.map((row: { key: string }) => row.key)).toEqual([active])
  }, 75_000)

  it('discards only the active owner and never a confirmed or expired attempt', async () => {
    const key = '8'.repeat(64)
    const emailHash = '9'.repeat(64)
    const owner = randomUUID()
    const other = randomUUID()
    const api = request(app.getHttpServer())
    const send = (operation: string, lease: string, extra: object = {}) =>
      api
        .post(path)
        .set(headers)
        .send({ operation, key, emailHash, lease, ...extra })
    await send('reserve', owner).expect(201, { reserved: true, subject: null })
    await send('discard', other).expect(201, { discarded: false })
    await send('discard', owner, { emailHash: '7'.repeat(64) }).expect(201, {
      discarded: false,
    })
    await send('discard', owner).expect(201, { discarded: true })
    await send('reserve', other).expect(201, { reserved: true, subject: null })
    await send('confirm', other, { subject: 'auth0|created' }).expect(201, {
      confirmed: true,
    })
    await send('discard', other).expect(201, { discarded: false })
    await db.query('DELETE FROM signup_attempt WHERE key = $1', [key])
    await send('reserve', owner).expect(201, { reserved: true, subject: null })
    await db.query(
      "UPDATE signup_attempt SET lease_until = now() - interval '1 second' WHERE key = $1",
      [key],
    )
    await send('discard', owner).expect(201, { discarded: false })
  })

  it('prevents a competing lease from discarding a concurrent reservation', async () => {
    const key = '6'.repeat(64)
    const emailHash = '5'.repeat(64)
    const owner = randomUUID()
    const competitor = randomUUID()
    const api = request(app.getHttpServer())
    await api
      .post(path)
      .set(headers)
      .send({ operation: 'reserve', key, emailHash, lease: owner })
      .expect(201)
    const [discard, competing] = await Promise.all([
      api
        .post(path)
        .set(headers)
        .send({ operation: 'discard', key, emailHash, lease: competitor }),
      api
        .post(path)
        .set(headers)
        .send({ operation: 'reserve', key, emailHash, lease: competitor }),
    ])
    expect(discard.body).toEqual({ discarded: false })
    expect(competing.body).toEqual({ reserved: false, subject: null })
    await api
      .post(path)
      .set(headers)
      .send({ operation: 'discard', key, emailHash, lease: owner })
      .expect(201, { discarded: true })
  })

  it('atomically reserves, confirms and releases an attempt across concurrent requests', async () => {
    const key = 'a'.repeat(64)
    const emailHash = 'b'.repeat(64)
    const leases = [randomUUID(), randomUUID()]
    const api = request(app.getHttpServer())
    const responses = await Promise.all(
      leases.map((lease) =>
        api
          .post(path)
          .set(headers)
          .send({ operation: 'reserve', key, emailHash, lease }),
      ),
    )
    expect(responses.map((response) => response.body.reserved).sort()).toEqual([
      false,
      true,
    ])
    const winner =
      leases[responses.findIndex((response) => response.body.reserved)]!
    const loser = leases.find((lease) => lease !== winner)!
    await api
      .post(path)
      .set(headers)
      .send({
        operation: 'confirm',
        key,
        emailHash,
        lease: loser,
        subject: 'auth0|other',
      })
      .expect(201, { confirmed: false })
    await api
      .post(path)
      .set(headers)
      .send({
        operation: 'confirm',
        key,
        emailHash,
        lease: winner,
        subject: 'auth0|created',
      })
      .expect(201, { confirmed: true })
    await api
      .post(path)
      .set(headers)
      .send({ operation: 'release', key, emailHash, lease: winner })
      .expect(201)
    await api
      .post(path)
      .set(headers)
      .send({ operation: 'reserve', key, emailHash, lease: loser })
      .expect(201, { reserved: true, subject: 'auth0|created' })
    await api
      .post(path)
      .set(headers)
      .send({
        operation: 'reserve',
        key,
        emailHash: 'c'.repeat(64),
        lease: randomUUID(),
      })
      .expect(201, { reserved: false, subject: null })
  })
})
