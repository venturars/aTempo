import { ApiProperty } from '@nestjs/swagger'
import { IsEmail, IsString, Matches, MinLength } from 'class-validator'

export class LoginRequestDto {
  @ApiProperty({ example: 'profesor@atempo.test' })
  @IsEmail()
  email!: string

  @ApiProperty({ minLength: 1, writeOnly: true })
  @IsString()
  @MinLength(1)
  password!: string
}

export class InvitationLoginRequestDto extends LoginRequestDto {
  @ApiProperty({ minLength: 43, maxLength: 43 })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token!: string
}
