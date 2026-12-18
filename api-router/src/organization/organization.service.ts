import { createHash } from 'node:crypto'
import { BadRequestException, Inject, Injectable } from '@nestjs/common'
import { isUUID } from 'class-validator'
import type { Sdk } from 'atempo-sdk'
import { unwrapSdk } from '../contract/map-app-error'
import { ATEMPO_SDK } from '../shared/atempo-sdk.token'
import { toPersonJson } from '../person/person-response.dto'
import { CreateOrganizationDto } from './create-organization.dto'
import {
  CreateOrganizationResponseDto,
  OrganizationResponseDto,
  toOrganizationJson,
} from './organization-response.dto'
import { PatchOrganizationDto } from './patch-organization.dto'

@Injectable()
export class OrganizationService {
  constructor(@Inject(ATEMPO_SDK) private readonly sdk: Sdk) {}

  async create(
    body: CreateOrganizationDto,
    key?: string,
    actorEmail?: string,
    actorId?: string,
  ): Promise<CreateOrganizationResponseDto> {
    if (key !== undefined && !isUUID(key, '4')) {
      throw new BadRequestException({ code: 'VALIDATION' })
    }
    const value = unwrapSdk(
      await this.sdk.createOrganization({
        name: body.name,
        taxId: body.tax_id,
        firstName: body.first_name,
        lastName: body.last_name,
        identificationDocument: body.identification_document,
        email: body.email,
        birthDate: body.birth_date,
        phone: body.phone,
        idempotency:
          key === undefined
            ? undefined
            : {
                key: signupKey(actorId ?? ''),
                previousKey: key,
                actorEmail: actorEmail ?? '',
                actorId: actorId ?? '',
              },
      }),
    )
    return {
      organization: toOrganizationJson(value.organization),
      person: toPersonJson(value.person),
    }
  }

  async get(organizationId: string): Promise<OrganizationResponseDto> {
    return toOrganizationJson(
      unwrapSdk(await this.sdk.getOrganization({ organizationId })),
    )
  }

  async patch(
    organizationId: string,
    body: PatchOrganizationDto,
  ): Promise<OrganizationResponseDto> {
    return toOrganizationJson(
      unwrapSdk(
        await this.sdk.patchOrganization({
          organizationId,
          name: body.name,
          taxId: body.tax_id,
        }),
      ),
    )
  }
}

// An authenticated account has one initial organization attempt, even after a reload.
function signupKey(actorId: string): string {
  const hash = createHash('sha256')
    .update('atempo/initial-organization/v1')
    .update(actorId)
    .digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}
