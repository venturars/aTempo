import { generateKeyPairSync, sign } from 'node:crypto'

export const auth0Config = {
  AUTH0_DOMAIN: 'tenant.example.test',
  AUTH0_CLIENT_ID: 'test-client-id',
  AUTH0_CLIENT_SECRET: 'test-client-secret',
  AUTH0_AUDIENCE: 'https://api.example.test',
}

const issuer = `https://${auth0Config.AUTH0_DOMAIN}/`
export const auth0JwksUrl = `${issuer}.well-known/jwks.json`

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
})

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

export function auth0AccessToken(
  kid: string,
  claims: {
    sub: string
    email?: string
    email_verified?: unknown
    exp?: number
  },
): string {
  const signedContent = `${encode({ alg: 'RS256', kid })}.${encode({
    iss: issuer,
    aud: auth0Config.AUTH0_AUDIENCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...claims,
  })}`
  const signature = sign('RSA-SHA256', Buffer.from(signedContent), privateKey)
  return `${signedContent}.${signature.toString('base64url')}`
}

export function auth0JwksResponse(...kids: string[]): Response {
  const publicJwk = publicKey.export({ format: 'jwk' })
  const keys = kids.map((kid) => ({
    ...publicJwk,
    kid,
    use: 'sig',
    alg: 'RS256',
  }))
  return Response.json({ keys })
}

export function withInvalidSignature(token: string): string {
  const [header, payload, encodedSignature] = token.split('.')
  const signature = Buffer.from(encodedSignature, 'base64url')
  signature[0] ^= 1
  return `${header}.${payload}.${signature.toString('base64url')}`
}
