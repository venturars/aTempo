import { Inject, Injectable } from '@nestjs/common'
import type { InvitePersonInput, IssuedPersonInvitation, Sdk } from 'atempo-sdk'
import { AuthService } from '../auth/auth.service'
import {
  conflict,
  internalError,
  notFound,
} from '../contract/contract-exception'
import { unwrapSdk } from '../contract/map-app-error'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { configuredWebOrigin } from '../shared/cookies'
import { INVITATION_MAILER, type InvitationMailer } from './invitation-mailer'
import { InvitePersonDto } from './invite-person.dto'
import { PatchPersonDto } from './patch-person.dto'
import {
  type AdminPersonResponseDto,
  type PersonResponseDto,
  toAdminPersonJson,
  toPersonJson,
} from './person-response.dto'

@Injectable()
export class PersonService {
  constructor(
    @Inject(ATEMPO_SDK) private readonly sdk: Sdk,
    private readonly auth: AuthService,
    @Inject(INVITATION_MAILER) private readonly mailer: InvitationMailer,
  ) {}

  async invite(
    organizationId: string,
    body: InvitePersonDto,
    authorization: string | undefined,
  ): Promise<AdminPersonResponseDto> {
    const input: InvitePersonInput = {
      organizationId,
      firstName: body.first_name,
      lastName: body.last_name,
      identificationDocument: body.identification_document,
      email: body.email,
      birthDate: body.birth_date,
      phone: body.phone,
      role: body.role,
    }
    if (!this.sdk.usesPersistentDirectory) {
      return toPersonJson(unwrapSdk(await this.sdk.invitePerson(input)))
    }

    const actorEmail = await this.auth.requireEmailOwnership(authorization)
    const invitation = unwrapSdk(
      await this.sdk.issuePersonInvitation({
        ...input,
        actorEmail,
        reserveDelivery: true,
      }),
    )
    return this.deliverInvitation(invitation, actorEmail)
  }

  async retryInvitation(
    organizationId: string,
    personId: string,
    authorization: string | undefined,
  ): Promise<AdminPersonResponseDto> {
    if (!this.sdk.usesPersistentDirectory) {
      throw notFound('NOT_FOUND', 'No se encontró la ficha.')
    }

    const actorEmail = await this.auth.requireEmailOwnership(authorization)
    const invitation = unwrapSdk(
      await this.sdk.reissuePersonInvitation({
        organizationId,
        personId,
        actorEmail,
        reserveDelivery: true,
      }),
    )
    return this.deliverInvitation(invitation, actorEmail)
  }

  async list(organizationId: string): Promise<AdminPersonResponseDto[]> {
    return unwrapSdk(
      await this.sdk.listPeople({
        organizationId,
        includeInvitationDelivery: true,
      }),
    ).map(toAdminPersonJson)
  }

  async get(personId: string): Promise<PersonResponseDto> {
    return toPersonJson(unwrapSdk(await this.sdk.getPerson({ personId })))
  }

  async patch(
    personId: string,
    body: PatchPersonDto,
  ): Promise<AdminPersonResponseDto> {
    return toAdminPersonJson(
      unwrapSdk(
        await this.sdk.patchPerson({
          personId,
          includeInvitationDelivery: true,
          firstName: body.first_name,
          lastName: body.last_name,
          identificationDocument: body.identification_document,
          email: body.email,
          birthDate: body.birth_date,
          phone: body.phone,
          roles: body.roles,
        }),
      ),
    )
  }

  async remove(personId: string): Promise<void> {
    unwrapSdk(await this.sdk.deletePerson({ personId }))
  }

  private async deliverInvitation(
    { person, token, deliveryAttempt }: IssuedPersonInvitation,
    actorEmail: string,
  ): Promise<AdminPersonResponseDto> {
    if (!deliveryAttempt) throw internalError()

    const { id, reservedUntil } = deliveryAttempt
    const status = (await this.mailWasAccepted(
      person.email,
      token,
      reservedUntil,
    ))
      ? 'sent'
      : 'failed'
    const updatedPerson = unwrapSdk(
      await this.sdk.completePersonInvitationDelivery({
        organizationId: person.organizationId,
        personId: person.id,
        actorEmail,
        attemptId: id,
        status,
      }),
    )
    if (!updatedPerson) {
      throw conflict(
        'CONFLICT',
        'La invitación cambió durante el envío. Vuelve a cargar la ficha.',
      )
    }
    return toAdminPersonJson(updatedPerson)
  }

  private async mailWasAccepted(
    recipient: string,
    token: string,
    reservedUntil: string,
  ): Promise<boolean> {
    try {
      if (!(Date.parse(reservedUntil) > Date.now())) return false
      return await this.mailer.send({
        recipient,
        activationUrl: invitationActivationUrl(token),
        reservedUntil,
      })
    } catch {
      return false
    }
  }
}

function invitationActivationUrl(token: string): string {
  const origin = new URL(configuredWebOrigin())
  if (
    (origin.protocol !== 'https:' && origin.protocol !== 'http:') ||
    origin.username !== '' ||
    origin.password !== '' ||
    origin.pathname !== '/' ||
    origin.search !== '' ||
    origin.hash !== '' ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  )
    throw new Error('No se pudo preparar el enlace de invitación.')

  return `${origin.origin}/#invite=${token}`
}
