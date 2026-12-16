export type InvitationLink = { kind: 'open' } | { kind: 'invitation'; token: string | null }

export function parseInvitationLink(value: string): InvitationLink | null {
  if (/^atempo:\/\/open\/?$/.test(value)) return { kind: 'open' }
  if (!/^atempo:\/\/invite(?:[/#?]|$)/.test(value)) return null

  const token = /^atempo:\/\/invite#token=([A-Za-z0-9_-]{43})$/.exec(value)?.[1] ?? null
  return { kind: 'invitation', token }
}
