export type PersonRoleRecord = {
  person_id: string
  role: string
}

/**
 * Contrato de acceso a los roles de las personas. Lo implementan las clases de
 * src/postgres/person-role/. Los fallos se lanzan como errores de
 * @atempo/errors.
 */
export abstract class PersonRoleRepository {
  abstract retrieveAllPersonRoles(): Promise<PersonRoleRecord[]>
  abstract assignRole(personRole: PersonRoleRecord): Promise<PersonRoleRecord>
  abstract revokeRole(personRole: PersonRoleRecord): Promise<void>
}
