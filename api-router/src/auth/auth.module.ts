import { Module } from '@nestjs/common'
import { AtempoSdkModule } from '../shared/atempo-sdk.module'
import { BearerGuard } from '../shared/bearer.guard'
import { AdminDirectoryGuard } from './admin-directory.guard'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { readAuth0Config } from './auth0-config'
import { Auth0IdentityProvider } from './auth0-identity-provider'
import { Auth0SigningKeys } from './auth0-signing-keys'
import { Auth0TokenVerifier } from './auth0-token-verifier'
import { IdentityProvider } from './identity-provider'
import { SessionGuard } from './session.guard'
import { SignupRetry } from './signup-retry'
import { WebSessionService } from './web-session.service'

@Module({
  imports: [AtempoSdkModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AdminDirectoryGuard,
    BearerGuard,
    SessionGuard,
    WebSessionService,
    Auth0SigningKeys,
    Auth0TokenVerifier,
    {
      provide: SignupRetry,
      useFactory: () => new SignupRetry(() => readAuth0Config().clientSecret),
    },
    { provide: IdentityProvider, useClass: Auth0IdentityProvider },
  ],
  // POST /check-ins del mock obtiene el correo verificado con getCheckInEmail.
  exports: [AuthService, AdminDirectoryGuard, BearerGuard, SessionGuard],
})
export class AuthModule {}
