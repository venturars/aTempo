import { Injectable, UnauthorizedException } from '@nestjs/common'
import { AuthService } from './auth.service'
import { LoginResponseDto } from './login-response.dto'
import { MeResponseDto } from './me-response.dto'
import { WebSessionDto } from './web-session.dto'

type WebProfile = WebSessionDto['profile']

const allowedProfiles: Record<string, WebProfile> = {
  'profesor@atempo.test': 'admin',
  'ada.lopez@clase.test': 'student',
}

// Fuera de la demo, entra en la administración web quien administra una organización.
function profileFromPerson(
  person: WebSessionDto['person'],
): WebProfile | undefined {
  return person?.roles.includes('organization_admin') ? 'admin' : undefined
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

    let user: MeResponseDto
    try {
      user = await this.authService.getAuthenticatedUser(
        `Bearer ${tokens.accessToken}`,
      )
    } catch (error) {
      await this.revoke(tokens.refreshToken)
      throw error
    }

    const profile = allowedProfiles[email] ?? profileFromPerson(user.person)
    if (profile === undefined) {
      await this.revoke(tokens.refreshToken)
      throw this.invalidCredentials()
    }

    return {
      tokens,
      user: { email, profile, person: user.person },
    }
  }

  // Crear cuenta en la web es el alta de una organización: quien se registra será su admin.
  // La persona aún no existe; la crea POST /organizations justo después (#238).
  async register(
    emailInput: string,
    password: string,
  ): Promise<{ tokens: LoginResponseDto; user: WebSessionDto }> {
    const email = emailInput.trim().toLowerCase()
    const registered = await this.authService.register(email, password)
    return {
      tokens: {
        accessToken: registered.token,
        refreshToken: registered.refreshToken,
      },
      user: { email, profile: 'admin', person: null },
    }
  }

  serializeIdentity(email: string, profile: WebProfile): string {
    return JSON.stringify({ email, profile })
  }

  parseIdentity(value: string | undefined): {
    email: string
    profile: WebProfile
  } | undefined {
    if (value === undefined) return undefined
    try {
      const parsed: unknown = JSON.parse(value)
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !('email' in parsed) ||
        !('profile' in parsed)
      ) {
        return undefined
      }
      const email = parsed.email
      const profile = parsed.profile
      if (
        typeof email !== 'string' ||
        (profile !== 'admin' && profile !== 'student')
      ) {
        return undefined
      }
      return { email, profile }
    } catch {
      return undefined
    }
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
