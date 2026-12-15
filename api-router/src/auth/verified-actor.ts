const verifiedActorEmail = Symbol('verifiedActorEmail')

type RequestWithVerifiedActor = { [verifiedActorEmail]?: string }

export function setVerifiedActorEmail(request: object, email: string): void {
  Object.defineProperty(request, verifiedActorEmail, {
    value: email,
    configurable: true,
    writable: true,
  })
}

export function getVerifiedActorEmail(request: object): string | undefined {
  return (request as RequestWithVerifiedActor)[verifiedActorEmail]
}
