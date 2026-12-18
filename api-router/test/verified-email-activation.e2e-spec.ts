import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import type { Result, Sdk } from 'atempo-sdk'
import { AuthService } from '../src/auth/auth.service'
import type { IdentityProvider } from '../src/auth/identity-provider'

const pendingTeacher = {
  id: 'person-1',
  email: 'profesor@atempo.test',
  invitationStatus: 'active',
  roles: ['teacher'],
}

function persistentSdk(activate: jest.Mock, afterAuth = jest.fn()): Sdk {
  return {
    usesPersistentDirectory: true,
    activateVerifiedPerson: activate,
    afterAuth,
    findDemoWebProfile: jest.fn().mockReturnValue(undefined),
  } as unknown as Sdk
}

function providerFor(email: string, emailVerified: boolean): IdentityProvider {
  return {
    verifyAccessToken: jest.fn().mockResolvedValue({ email, emailVerified }),
  } as unknown as IdentityProvider
}

describe('activación por correo verificado (api-router)', () => {
  const bearer = 'Bearer token'

  it('escenario 1: el login activa la ficha pendiente con el correo verificado del servidor', async () => {
    const activate = jest.fn().mockResolvedValue({
      ok: true,
      value: { email: 'profesor@atempo.test', person: pendingTeacher },
    } satisfies Result<unknown>)
    const afterAuth = jest.fn()
    const service = new AuthService(
      providerFor('  Profesor@ATEMPO.test ', true),
      persistentSdk(activate, afterAuth),
    )

    const me = await service.getAuthenticatedUser(bearer)

    // El router pasa el correo verificado tal cual; la normalización es de la SDK (CB-01).
    expect(activate).toHaveBeenCalledWith({ email: '  Profesor@ATEMPO.test ' })
    expect(afterAuth).not.toHaveBeenCalled()
    expect(me.person).toEqual(
      expect.objectContaining({ id: 'person-1', roles: ['teacher'] }),
    )
  })

  it('escenario 4: repetir la petición con la ficha ya activa devuelve la misma ficha', async () => {
    const activate = jest.fn().mockResolvedValue({
      ok: true,
      value: { email: 'profesor@atempo.test', person: pendingTeacher },
    })
    const service = new AuthService(
      providerFor('profesor@atempo.test', true),
      persistentSdk(activate),
    )

    const first = await service.getAuthenticatedUser(bearer)
    const second = await service.getAuthenticatedUser(bearer)

    expect(second).toEqual(first)
    expect(activate).toHaveBeenCalledTimes(2)
  })

  it('escenario 5: correo sin verificar no activa ni concede acceso', async () => {
    const activate = jest.fn()
    const afterAuth = jest
      .fn()
      .mockResolvedValue({ ok: true, value: { email: 'profesor@atempo.test', person: null } })
    const service = new AuthService(
      providerFor('profesor@atempo.test', false),
      persistentSdk(activate, afterAuth),
    )

    await expect(service.getAuthenticatedUser(bearer)).resolves.toEqual({
      email: 'profesor@atempo.test',
      person: null,
    })
    await expect(
      service.getAuthenticatedUser(bearer, 'allow'),
    ).resolves.toEqual({ email: 'profesor@atempo.test', person: null })
    expect(activate).not.toHaveBeenCalled()
  })

  it('escenario 8: un fallo de persistencia al activar devuelve 503 POSTGRES_API_UNAVAILABLE', async () => {
    const activate = jest.fn().mockResolvedValue({
      ok: false,
      error: { code: 'PERSISTENCE', message: 'fallo de prueba' },
    })
    const service = new AuthService(
      providerFor('profesor@atempo.test', true),
      persistentSdk(activate),
    )

    const failure = await service
      .getAuthenticatedUser(bearer)
      .catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(ServiceUnavailableException)
    expect((failure as ServiceUnavailableException).getResponse()).toEqual({
      code: 'POSTGRES_API_UNAVAILABLE',
    })
  })

  it('CB-05: datos contradictorios de /userinfo responden 401 INVALID_TOKEN y no activan nada', async () => {
    const activate = jest.fn()
    const provider = {
      verifyAccessToken: jest
        .fn()
        .mockRejectedValue(new UnauthorizedException({ code: 'INVALID_TOKEN' })),
    } as unknown as IdentityProvider
    const service = new AuthService(provider, persistentSdk(activate))

    await expect(service.getAuthenticatedUser(bearer)).rejects.toMatchObject({
      response: { code: 'INVALID_TOKEN' },
    })
    expect(activate).not.toHaveBeenCalled()
  })
})
