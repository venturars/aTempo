import {
  ConfigurationError,
  ConflictError,
  PersistenceError,
  ValidationError,
} from '@atempo/errors'
import {
  raw,
  Router,
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type Response,
} from 'express'

import { describeFailure } from '../shared/describe-error'
import type { JustificationStorage } from './justification-storage'
import { requireServiceToken } from './require-service-token'

const maximumUploadBytes = 10 * 1024 * 1024
const httpToken = "[!#$%&'*+.^_`|~0-9A-Za-z-]+"
const quotedParameter = String.raw`"(?:[\t !#-\[\]-~\x80-\xff]|\\[\t -~\x80-\xff])*"`
const optionalWhitespace = String.raw`[\t ]*`
const mediaTypeParameter = `${httpToken}=(?:${httpToken}|${quotedParameter})`
const mediaTypePattern = new RegExp(
  `^(${httpToken}/${httpToken})(?:${optionalWhitespace};(?:${optionalWhitespace}${mediaTypeParameter})?)*${optionalWhitespace}$`,
)

type JustificationsRouterOptions = {
  storage: JustificationStorage
  serviceToken: string | undefined
  normalizeDocumentId: (id: string) => string
}

type DocumentIdParams = { document_id: string }
type UploadLocals = { contentType: string }

function isConcreteMediaType(contentType: string): boolean {
  const match = mediaTypePattern.exec(contentType)
  return match !== null && !match[1].includes('*')
}

function validateUploadHeaders(
  request: Request<DocumentIdParams>,
  response: Response<unknown, UploadLocals>,
  next: NextFunction,
): void {
  const contentType = request.get('Content-Type')
  const contentEncoding = request.get('Content-Encoding')?.toLowerCase()
  if (
    !contentType ||
    !isConcreteMediaType(contentType) ||
    (contentEncoding !== undefined && contentEncoding !== 'identity')
  ) {
    response.status(415).json({ code: 'UNSUPPORTED_MEDIA_TYPE' })
    return
  }

  response.locals.contentType = contentType
  next()
}

const respondToJustificationError: ErrorRequestHandler = (
  error: unknown,
  request,
  response,
  next,
) => {
  if (response.headersSent) {
    next(error)
    return
  }

  const parserError =
    error instanceof Error && 'type' in error ? error.type : undefined
  if (parserError === 'entity.too.large') {
    response.status(413).json({ code: 'PAYLOAD_TOO_LARGE' })
    return
  }
  if (parserError === 'encoding.unsupported') {
    response.status(415).json({ code: 'UNSUPPORTED_MEDIA_TYPE' })
    return
  }
  if (
    error instanceof ValidationError ||
    (error instanceof URIError && 'status' in error && error.status === 400) ||
    parserError === 'request.size.invalid' ||
    parserError === 'request.aborted'
  ) {
    response.status(400).json({ code: 'VALIDATION_FAILED' })
    return
  }
  if (request.method === 'PUT' && error instanceof ConflictError) {
    response.status(409).json({ code: 'JUSTIFICATION_ALREADY_EXISTS' })
    return
  }

  const operation =
    request.method === 'PUT' ? 'submitJustification' : 'retrieveJustification'
  console.error(`${operation}: ${describeFailure(error)}`)
  if (
    error instanceof ConfigurationError ||
    error instanceof PersistenceError
  ) {
    response.status(503).json({ code: 'SERVICE_UNAVAILABLE' })
    return
  }
  response.status(500).json({ code: 'INTERNAL_ERROR' })
}

export function createJustificationsRouter({
  storage,
  serviceToken,
  normalizeDocumentId,
}: JustificationsRouterOptions): Router {
  const router = Router()
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  }, requireServiceToken(serviceToken))

  router.param('document_id', (request, _response, next, value: string) => {
    request.params.document_id = normalizeDocumentId(value)
    next()
  })

  router.put(
    '/:document_id',
    validateUploadHeaders,
    raw({ type: () => true, inflate: false, limit: maximumUploadBytes }),
    async (request, response) => {
      const body: unknown = request.body
      if (!Buffer.isBuffer(body) || body.length === 0) {
        response.status(400).json({ code: 'VALIDATION_FAILED' })
        return
      }

      const documentId = request.params.document_id
      await storage.submitJustification({
        justification: {
          document_id: documentId,
          content_type: response.locals.contentType,
          body,
        },
      })
      response.location(`/justifications/${documentId}`).status(201).end()
    },
  )

  router.get('/:document_id', async (request, response) => {
    const { justification } = await storage.retrieveJustification({
      id: request.params.document_id,
    })
    if (justification === null) {
      response.status(404).json({ code: 'JUSTIFICATION_NOT_FOUND' })
      return
    }

    const body = Buffer.from(justification.body)
    response.setHeader('Content-Type', justification.content_type)
    response
      .set({
        'Content-Disposition': 'attachment',
        'X-Content-Type-Options': 'nosniff',
      })
      .status(200)
      .end(body)
  })

  router.use(respondToJustificationError)
  return router
}
