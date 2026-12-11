import { Module } from '@nestjs/common'
import { AtempoSdkModule } from '../shared/atempo-sdk.module'
import { BearerGuard } from '../shared/bearer.guard'
import { AdminDirectoryGuard } from './admin-directory.guard'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { Auth0IdentityProvider } from './auth0-identity-provider'
import { Auth0SigningKeys } from './auth0-signing-keys'
import { Auth0TokenVerifier } from './auth0-token-verifier'
import { IdentityProvider } from './identity-provider'
import { WebSessionService } from './web-session.service'

@Module({
  imports: [AtempoSdkModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AdminDirectoryGuard,
    BearerGuard,
    WebSessionService,
    Auth0SigningKeys,
    Auth0TokenVerifier,
    { provide: IdentityProvider, useClass: Auth0IdentityProvider },
  ],
  // POST /check-ins del mock saca al alumno del token con getAuthenticatedUser.
  exports: [AuthService, AdminDirectoryGuard, BearerGuard],
})
export class AuthModule {}
