const verifiedActorEmail = Symbol('verifiedActorEmail')
const verifiedActorId = Symbol('verifiedActorId')

type RequestWithVerifiedActor = {
  [verifiedActorEmail]?: string
  [verifiedActorId]?: string
}

export function setVerifiedActorId(request: object, id: string): void {
  Object.defineProperty(request, verifiedActorId, { value: id })
}

export function getVerifiedActorId(request: object): string | undefined {
  return (request as RequestWithVerifiedActor)[verifiedActorId]
}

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
