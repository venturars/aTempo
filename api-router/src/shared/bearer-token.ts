export function readBearerToken(authorization?: string): string | undefined {
  return authorization?.match(/^Bearer\s+([^\s]+)$/i)?.[1]
}
