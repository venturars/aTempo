import { ForbiddenException } from '@nestjs/common'
import type { Sdk } from 'atempo-sdk'
import { AuthService } from '../src/auth/auth.service'
import type { IdentityProvider } from '../src/auth/identity-provider'
import { SignupRetry } from '../src/auth/signup-retry'
import { WebSessionService } from '../src/auth/web-session.service'

describe('persistent directory email ownership', () => {
  const email = 'admin@example.test'
  const afterAuth = jest.fn()
  const identityProvider = {
    verifyAccessToken: jest
      .fn()
      .mockResolvedValue({ email, emailVerified: false }),
  } as unknown as IdentityProvider
  const sdk = {
    usesPersistentDirectory: true,
    afterAuth,
    findDemoWebProfile: jest.fn().mockReturnValue('admin'),
  } as unknown as Sdk
  const auth = new AuthService(identityProvider, sdk)

  beforeEach(() => afterAuth.mockClear())

  it('does not resolve a matching person for an unverified email', async () => {
    await expect(auth.getAuthenticatedUser('Bearer token')).resolves.toEqual({
      email,
      person: null,
    })
    expect(afterAuth).not.toHaveBeenCalled()
    await expect(auth.getDirectoryEmail('Bearer token')).rejects.toBeInstanceOf(
      ForbiddenException,
    )
    await expect(auth.getCheckInEmail('Bearer token')).rejects.toBeInstanceOf(
      ForbiddenException,
    )
  })

  it('does not grant a demo profile when directory mode is unknown', async () => {
    const unknownModeSdk = {
      usesPersistentDirectory: undefined,
      findDemoWebProfile: jest.fn().mockReturnValue('student'),
      hasDirectoryPerson: jest
        .fn()
        .mockResolvedValue({ ok: true, value: false }),
    } as unknown as Sdk
    const verifiedAuth = {
      verifyAccessToken: jest
        .fn()
        .mockResolvedValue({ email, emailVerified: true }),
      resolveAuthenticatedUser: jest
        .fn()
        .mockResolvedValue({ email, person: null }),
    } as unknown as AuthService
    const sessions = new WebSessionService(verifiedAuth, new SignupRetry(), unknownModeSdk)
    await expect(sessions.getWebSession('token')).resolves.toBeNull()
    await expect(sessions.isDemoStudent(email)).resolves.toBe(false)
    expect(unknownModeSdk.hasDirectoryPerson).not.toHaveBeenCalled()
  })

  it('does not emit the Bearer demo marker when the directory mode is unknown', async () => {
    const unknownModeSdk = {
      usesPersistentDirectory: undefined,
      afterAuth: jest
        .fn()
        .mockResolvedValue({ ok: true, value: { email, person: null } }),
      findDemoWebProfile: jest.fn().mockReturnValue('student'),
      hasDirectoryPerson: jest.fn(),
    } as unknown as Sdk
    const verifiedProvider = {
      verifyAccessToken: jest
        .fn()
        .mockResolvedValue({ email, emailVerified: true }),
    } as unknown as IdentityProvider
    const service = new AuthService(verifiedProvider, unknownModeSdk)
    await expect(service.getAuthenticatedUser('Bearer token')).resolves.toEqual(
      { email, person: null },
    )
    expect(unknownModeSdk.hasDirectoryPerson).not.toHaveBeenCalled()
  })

  it('does not grant a demo profile when a persistent identity is unverified', async () => {
    const sessions = new WebSessionService(auth, new SignupRetry(), sdk)
    await expect(sessions.getWebSession('token')).rejects.toBeInstanceOf(
      ForbiddenException,
    )
    expect(afterAuth).not.toHaveBeenCalled()
  })
})
