import { Injectable, UnauthorizedException } from '@nestjs/common'
import { AuthService } from './auth.service'
import { LoginResponseDto } from './login-response.dto'
import { WebSessionDto } from './web-session.dto'

type WebProfile = WebSessionDto['profile']
type WebIdentity = Pick<WebSessionDto, 'email' | 'profile'>

const allowedProfiles: Record<string, WebProfile> = {
  'profesor@atempo.test': 'admin',
  'ada.lopez@clase.test': 'student',
}

@Injectable()
export class WebSessionService {
  constructor(private readonly authService: AuthService) {}

  async login(
    emailInput: string,
    password: string,
  ): Promise<{ tokens: LoginResponseDto; user: WebSessionDto }> {
    const email = emailInput.trim().toLowerCase()
    const tokens = await this.authService.login(email, password)

    try {
      const verified = await this.authService.getAuthenticatedUser(
        `Bearer ${tokens.accessToken}`,
      )
      const user = {
        ...this.sessionFromVerifiedEmail(verified.email),
        person: verified.person,
      }
      return { tokens, user }
    } catch (error) {
      await this.revoke(tokens.refreshToken)
      throw error
    }
  }

  sessionFromVerifiedEmail(email: string): WebIdentity {
    const normalized = email.trim().toLowerCase()
    const profile = allowedProfiles[normalized]
    if (profile === undefined) {
      throw this.invalidCredentials()
    }
    return { email: normalized, profile }
  }

  serializeIdentity(email: string, profile: WebProfile): string {
    return JSON.stringify({ email, profile })
  }

  async revoke(refreshToken: string | undefined): Promise<void> {
    if (refreshToken === undefined) return
    try {
      await this.authService.logout(refreshToken)
    } catch {
      // La cookie se borra aunque Auth0 no responda a la revocación.
    }
  }

  private invalidCredentials(): UnauthorizedException {
    return new UnauthorizedException({ code: 'INVALID_CREDENTIALS' })
  }
}
