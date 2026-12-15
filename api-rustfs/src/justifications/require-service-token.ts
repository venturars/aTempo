import { timingSafeEqual } from 'node:crypto'
import { ConfigurationError } from '@atempo/errors'
import type { RequestHandler } from 'express'

export function requireServiceToken(
  serviceToken: string | undefined,
): RequestHandler {
  const token = serviceToken?.trim()
  const expected = token ? Buffer.from(token) : undefined

  return (request, response, next) => {
    if (!expected) {
      next(
        new ConfigurationError('Falta la credencial de servicio', {
          id: 'api-rustfs.service_token.missing_env',
        }),
      )
      return
    }

    const authorization = request.get('Authorization') ?? ''
    const supplied = Buffer.from(
      /^Bearer +([^\s,]+)$/i.exec(authorization)?.[1] ?? '',
    )
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      response
        .set('WWW-Authenticate', 'Bearer')
        .status(401)
        .json({ code: 'UNAUTHORIZED' })
      return
    }

    next()
  }
}
