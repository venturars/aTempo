import { Module } from '@nestjs/common'
import { DataAccessPersonRoleRepository } from '../postgres/person-role/data-access-person-role.repository'
import { MockPersonRoleRepository } from '../postgres/person-role/mock-person-role.repository'
import { usesMock } from '../postgres/uses-mock'
import { PersonRoleController } from './person-role.controller'
import { PersonRoleRepository } from './person-role.repository'
import { PersonRoleService } from './person-role.service'

function createPersonRoleRepository(): PersonRoleRepository {
  return usesMock()
    ? new MockPersonRoleRepository()
    : new DataAccessPersonRoleRepository()
}

@Module({
  controllers: [PersonRoleController],
  providers: [
    PersonRoleService,
    { provide: PersonRoleRepository, useFactory: createPersonRoleRepository },
  ],
})
export class PersonRoleModule {}
