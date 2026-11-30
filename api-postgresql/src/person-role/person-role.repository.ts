export type PersonRoleRecord = {
  person_id: string
  role: string
}

/**
 * Contrato de acceso a los roles de las personas. Lo implementan las clases de
 * src/postgres/person-role/.
 */
export abstract class PersonRoleRepository {
  abstract retrieveAllPersonRoles(): Promise<PersonRoleRecord[]>
}
