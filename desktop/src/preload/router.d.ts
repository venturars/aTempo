export type RouterMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type RouterRequest = {
  method: RouterMethod
  path: string
  body?: unknown
  idempotencyKey?: string
}

export type RouterResponse =
  | { kind: 'response'; status: number; statusText: string; body: unknown }
  | { kind: 'no-response'; reason: 'timeout' | 'network' }
