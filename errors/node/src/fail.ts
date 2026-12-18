import {
  ConflictError,
  ConfigurationError,
  NotFoundError,
  PersistenceError,
  ValidationError,
  labelParts,
  type AtempoError,
  type AtempoErrorOptions,
  type ErrorKind,
} from './errors'

export interface ErrorReason {
  kind: ErrorKind
  message: (label: string) => string
}

export interface ErrorCatalog<L extends string, R extends string> {
  labels: readonly L[]
  reasons: Record<R, ErrorReason>
  messages?: { readonly [K in `${L}.${R}`]?: string }
}

export interface ErrorFactory<L extends string, R extends string> {
  buildError: (label: L, reason: R, options?: { cause?: Error }) => AtempoError
  fail: (label: L, reason: R, options?: { cause?: Error }) => never
}

const ERROR_BY_KIND: Record<
  ErrorKind,
  new (
    message: string,
    options: Omit<AtempoErrorOptions, 'kind'>,
  ) => AtempoError
> = {
  VALIDATION: ValidationError,
  NOT_FOUND: NotFoundError,
  CONFLICT: ConflictError,
  CONFIGURATION: ConfigurationError,
  PERSISTENCE: PersistenceError,
}

export function createErrorFactory<L extends string, R extends string>(
  catalog: ErrorCatalog<L, R>,
): ErrorFactory<L, R> {
  function buildError(
    label: L,
    reason: R,
    options: { cause?: Error } = {},
  ): AtempoError {
    const id: `${L}.${R}` = `${label}.${reason}`
    const spec = catalog.reasons[reason]
    const message = catalog.messages?.[id] ?? spec.message(label)
    const ErrorClass = ERROR_BY_KIND[spec.kind]
    return new ErrorClass(message, {
      id,
      ...labelParts(label),
      cause: options.cause,
    })
  }

  function fail(label: L, reason: R, options: { cause?: Error } = {}): never {
    throw buildError(label, reason, options)
  }

  return { buildError, fail }
}
