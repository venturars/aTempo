import {
  confirmSignupAttempt,
  deleteExpiredSignupAttempts,
  discardRejectedSignupAttempt,
  releaseSignupAttempt,
  reserveSignupAttempt,
} from '@atempo/data-access-postgres'
import { SignupAttemptRepository } from '../../admin-directory/signup-attempt.repository'

export class DataAccessSignupAttemptRepository extends SignupAttemptRepository {
  deleteExpired = deleteExpiredSignupAttempts
  reserve = reserveSignupAttempt
  confirm = confirmSignupAttempt
  release = releaseSignupAttempt
  discardRejected = discardRejectedSignupAttempt
}
