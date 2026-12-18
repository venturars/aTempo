import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { ContractException } from '../contract/contract-exception'

const tokenLength = 43
const tokenPattern = '^[A-Za-z0-9_-]{43}$'
const invitationTokenPattern = new RegExp(tokenPattern)

export class RedeemInvitationDto {
  @ApiProperty({
    type: String,
    minLength: tokenLength,
    maxLength: tokenLength,
    pattern: tokenPattern,
  })
  token!: string

  @ApiPropertyOptional({ type: String, example: 'alumna@example.test' })
  expected_email?: string
}

export function readInvitationRedemption(body: unknown): {
  token: string
  expectedEmail?: string
} {
  if (
    typeof body !== 'object' ||
    body === null ||
    !('token' in body) ||
    !Object.hasOwn(body, 'token') ||
    Object.keys(body).some(
      (key) => key !== 'token' && key !== 'expected_email',
    ) ||
    ('expected_email' in body && typeof body.expected_email !== 'string') ||
    typeof body.token !== 'string' ||
    body.token.length !== tokenLength ||
    !invitationTokenPattern.test(body.token)
  ) {
    throw new ContractException(
      400,
      'Bad Request',
      'VALIDATION',
      'La petición debe contener un token de invitación válido.',
    )
  }
  return {
    token: body.token,
    expectedEmail:
      'expected_email' in body && typeof body.expected_email === 'string'
        ? body.expected_email
        : undefined,
  }
}
