export type OrganizationRecord = {
  id: string
  name: string
  tax_id: string
}

export type NewOrganization = Omit<OrganizationRecord, 'id'>

/** Campos que cambia un PATCH. Lo que no viene se queda como está. */
export type OrganizationChanges = Partial<NewOrganization>

/** Administrador de una organización: una persona con el rol organization_admin. */
export type AdminRecord = {
  id: string
  identification_document: string
  email: string
  first_name: string
  last_name: string
  birth_date: string | null
  phone: string | null
}

export type NewOrganizationAdmin = Omit<AdminRecord, 'id'>

export type RegisteredOrganization = {
  organization: OrganizationRecord
  admin: AdminRecord
}

/**
 * Contrato de acceso a las organizaciones. Lo implementan las clases de
 * src/postgres/organization/. Los fallos se lanzan como errores de
 * @atempo/errors.
 */
export abstract class OrganizationRepository {
  abstract retrieveAllOrganizations(): Promise<OrganizationRecord[]>
  abstract retrieveOrganizationById(
    id: string,
  ): Promise<OrganizationRecord | null>
  abstract registerOrganization(
    organization: NewOrganization,
    admin: NewOrganizationAdmin,
  ): Promise<RegisteredOrganization>
  abstract modifyOrganization(
    id: string,
    changes: OrganizationChanges,
  ): Promise<OrganizationRecord>
  abstract removeOrganization(id: string): Promise<void>
}
