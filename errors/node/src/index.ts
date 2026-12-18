export {
  AtempoError,
  ConflictError,
  ConfigurationError,
  NotFoundError,
  PersistenceError,
  ValidationError,
  labelParts,
  type AtempoErrorOptions,
  type ErrorKind,
} from './errors'
export {
  createErrorFactory,
  type ErrorCatalog,
  type ErrorFactory,
  type ErrorReason,
} from './fail'
