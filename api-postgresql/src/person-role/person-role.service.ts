import { Injectable } from '@nestjs/common'
import {
  PersonRoleRecord,
  PersonRoleRepository,
} from './person-role.repository'

@Injectable()
export class PersonRoleService {
  constructor(private readonly personRoles: PersonRoleRepository) {}

  retrieveAllPersonRoles(): Promise<PersonRoleRecord[]> {
    return this.personRoles.retrieveAllPersonRoles()
  }

  assignRole(personRole: PersonRoleRecord): Promise<PersonRoleRecord> {
    return this.personRoles.assignRole(personRole)
  }

  revokeRole(personRole: PersonRoleRecord): Promise<void> {
    return this.personRoles.revokeRole(personRole)
  }
}
