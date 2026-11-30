export {
  AtempoError,
  ConflictError,
  ConfigurationError,
  NotFoundError,
  PersistenceError,
  ValidationError,
  type ErrorKind,
} from '@atempo/errors'
export type { ErrorId, ErrorReasonName } from './shared/errors'

export {
  assertBytes,
  assertNonEmptyString,
  assertObject,
  assertString,
  assertUuid,
  normalizeUuid,
} from './shared/validation/assert'
export {
  assertJustification,
  assertJustificationCreate,
} from './shared/validation/justification'
export type {
  Justification,
  JustificationCreate,
} from './shared/types/justification'

export { check } from './rustfs/check'

export {
  submitJustification,
  type SubmitJustificationInput,
  type SubmitJustificationOutput,
} from './justification/submit-justification'
export {
  retrieveJustification,
  type RetrieveJustificationInput,
  type RetrieveJustificationOutput,
} from './justification/retrieve-justification'
export {
  checkDocumentIdTaken,
  type CheckDocumentIdTakenInput,
  type CheckDocumentIdTakenOutput,
} from './justification/check-document-id-taken'
