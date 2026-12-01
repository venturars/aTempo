export type OrganizationRecord = {
  id: string
  name: string
  tax_id: string
}

/**
 * Contrato de acceso a las organizaciones. Lo implementan las clases de
 * src/postgres/organization/.
 */
export abstract class OrganizationRepository {
  abstract retrieveAllOrganizations(): Promise<OrganizationRecord[]>
}
