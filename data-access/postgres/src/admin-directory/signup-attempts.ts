import { query, withTransaction } from '../postgres/pool'

export type SignupAttemptInput = {
  key: string
  emailHash: string
  lease: string
}

export async function deleteExpiredSignupAttempts(): Promise<void> {
  await query('DELETE FROM signup_attempt WHERE expires_at <= now()')
}

export async function reserveSignupAttempt(
  input: SignupAttemptInput,
): Promise<string | null | undefined> {
  return withTransaction(async (query) => {
    await query('SELECT pg_advisory_xact_lock(730479)')
    await query('DELETE FROM signup_attempt WHERE expires_at <= now()')
    const result = await query(
      `
    INSERT INTO signup_attempt (key, email_hash, lease, lease_until, expires_at)
    SELECT $1, $2, $3, now() + interval '2 minutes', now() + interval '30 minutes'
    WHERE (SELECT count(*) FROM signup_attempt WHERE expires_at > now()) < 4096
       OR EXISTS (SELECT 1 FROM signup_attempt WHERE key = $1)
    ON CONFLICT (key) DO UPDATE SET lease = EXCLUDED.lease, lease_until = EXCLUDED.lease_until
      WHERE signup_attempt.email_hash = EXCLUDED.email_hash
        AND signup_attempt.subject IS NOT NULL
        AND signup_attempt.lease_until <= now()
        AND signup_attempt.expires_at > now()
    RETURNING subject`,
      [input.key, input.emailHash, input.lease],
    )
    if (!result.rows.length) return undefined
    return result.rows[0].subject as string | null
  })
}

export async function confirmSignupAttempt(
  input: SignupAttemptInput & { subject: string },
): Promise<boolean> {
  const result = await query(
    `UPDATE signup_attempt SET subject = $4
    WHERE key = $1 AND email_hash = $2 AND lease = $3 AND subject IS NULL
    AND expires_at > now() RETURNING key`,
    [input.key, input.emailHash, input.lease, input.subject],
  )
  return result.rowCount === 1
}

export async function releaseSignupAttempt(
  input: SignupAttemptInput,
): Promise<void> {
  await query(
    `UPDATE signup_attempt SET lease_until = now()
    WHERE key = $1 AND email_hash = $2 AND lease = $3`,
    [input.key, input.emailHash, input.lease],
  )
}

export async function discardRejectedSignupAttempt(
  input: SignupAttemptInput,
): Promise<boolean> {
  const result = await query(
    `DELETE FROM signup_attempt
    WHERE key = $1 AND email_hash = $2 AND lease = $3 AND subject IS NULL
    AND lease_until > now() AND expires_at > now() RETURNING key`,
    [input.key, input.emailHash, input.lease],
  )
  return result.rowCount === 1
}
