export type ErrorKind =
  'VALIDATION' | 'NOT_FOUND' | 'CONFLICT' | 'CONFIGURATION' | 'PERSISTENCE'

export type AtempoErrorOptions = {
  kind: ErrorKind
  id: string
  entity?: string
  field?: string
  cause?: Error
}

export class AtempoError extends Error {
  readonly kind: ErrorKind
  readonly id: string
  readonly entity?: string
  readonly field?: string

  constructor(message: string, options: AtempoErrorOptions) {
    super(message, options.cause ? { cause: options.cause } : undefined)
    this.name = new.target.name
    this.kind = options.kind
    this.id = options.id
    this.entity = options.entity
    this.field = options.field
  }
}

export class ValidationError extends AtempoError {
  constructor(message: string, options: Omit<AtempoErrorOptions, 'kind'>) {
    super(message, { ...options, kind: 'VALIDATION' })
  }
}

export class NotFoundError extends AtempoError {
  constructor(message: string, options: Omit<AtempoErrorOptions, 'kind'>) {
    super(message, { ...options, kind: 'NOT_FOUND' })
  }
}

export class ConflictError extends AtempoError {
  constructor(message: string, options: Omit<AtempoErrorOptions, 'kind'>) {
    super(message, { ...options, kind: 'CONFLICT' })
  }
}

export class ConfigurationError extends AtempoError {
  constructor(message: string, options: Omit<AtempoErrorOptions, 'kind'>) {
    super(message, { ...options, kind: 'CONFIGURATION' })
  }
}

export class PersistenceError extends AtempoError {
  constructor(message: string, options: Omit<AtempoErrorOptions, 'kind'>) {
    super(message, { ...options, kind: 'PERSISTENCE' })
  }
}

export function labelParts(label: string): { entity?: string; field?: string } {
  const separator = label.indexOf('.')
  if (separator === -1) {
    return { entity: label }
  }

  return {
    entity: label.slice(0, separator),
    field: label.slice(separator + 1),
  }
}
