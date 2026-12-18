export type InvitationLink = { token: string | null }

export function takeInvitationLink(): InvitationLink | null {
  const { pathname, search, hash } = window.location
  if (pathname !== '/' || !/^#invite(?:=|$)/.test(hash)) return null

  window.history.replaceState(window.history.state, '', `${pathname}${search}`)
  const token = /^#invite=([A-Za-z0-9_-]{43})$/.exec(hash)?.[1] ?? null
  return { token }
}

// Read the initial fragment before the browser router captures it in its location state.
let initialInvitationLink = takeInvitationLink()

export function readInitialInvitationLink(): InvitationLink | null {
  return initialInvitationLink
}

export function forgetInitialInvitationLink(): void {
  initialInvitationLink = null
}
