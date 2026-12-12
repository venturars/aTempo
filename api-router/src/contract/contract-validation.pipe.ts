import { ValidationPipe } from '@nestjs/common'
import { fieldErrors, validationFailed } from './contract-exception'

export function createContractValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    transform: true,
    exceptionFactory: (errors) => validationFailed(fieldErrors(errors)),
  })
}
