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

    try {
      const verified = await this.authService.getAuthenticatedUser(
        `Bearer ${tokens.accessToken}`,
      )
      const user = {
        ...this.sessionFromVerifiedEmail(verified.email, verified.person),
        person: verified.person,
      }
      return { tokens, user }
    } catch (error) {
      await this.revoke(tokens.refreshToken)
      throw error
    }
  }

  sessionFromVerifiedEmail(
    email: string,
    person: WebSessionDto['person'],
  ): WebIdentity {
    const normalized = email.trim().toLowerCase()
    const profile = allowedProfiles[normalized] ?? profileFromPerson(person)
    if (profile === undefined) {
      throw this.invalidCredentials()
    }
    return { email: normalized, profile }
  }

  // Al renovar, la demo no consulta postgres; un admin real necesita su persona para el perfil.
  async sessionFromAccessToken(accessToken: string): Promise<WebIdentity> {
    const authorization = `Bearer ${accessToken}`
    const { email } = await this.authService.verifyAccessToken(authorization)
    if (allowedProfiles[email.trim().toLowerCase()] !== undefined) {
      return this.sessionFromVerifiedEmail(email, null)
    }
    const verified = await this.authService.getAuthenticatedUser(authorization)
    return this.sessionFromVerifiedEmail(verified.email, verified.person)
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
