import {
  BadRequestException,
  Body,
  Controller,
  Post,
  UseGuards,
} from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import {
  IsIn,
  IsString,
  IsUUID,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator'
import { SignupAttemptRepository } from './signup-attempt.repository'
import { AdminDirectoryGuard } from './admin-directory.guard'

class SignupAttemptRequest {
  @IsIn(['reserve', 'confirm', 'release', 'discard']) operation!:
    'reserve' | 'confirm' | 'release' | 'discard'
  @Matches(/^[0-9a-f]{64}$/) key!: string
  @Matches(/^[0-9a-f]{64}$/) emailHash!: string
  @IsUUID('4') lease!: string
  @ValidateIf((value: SignupAttemptRequest) => value.operation === 'confirm')
  @IsString()
  @Length(1, 512)
  subject?: string
}

@ApiExcludeController()
@UseGuards(AdminDirectoryGuard)
@Controller('internal/signup-attempt')
export class SignupAttemptController {
  constructor(private readonly attempts: SignupAttemptRepository) {}
  @Post()
  async update(@Body() body: SignupAttemptRequest) {
    if (body.operation === 'reserve') {
      const subject = await this.attempts.reserve(body)
      return { reserved: subject !== undefined, subject: subject ?? null }
    }
    if (body.operation === 'confirm') {
      if (!body.subject) throw new BadRequestException()
      return {
        confirmed: await this.attempts.confirm({
          ...body,
          subject: body.subject,
        }),
      }
    }
    if (body.operation === 'discard') {
      return { discarded: await this.attempts.discardRejected(body) }
    }
    await this.attempts.release(body)
    return { released: true }
  }
}
