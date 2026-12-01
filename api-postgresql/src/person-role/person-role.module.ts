import { Module } from '@nestjs/common'
import { DataAccessPersonRoleRepository } from '../postgres/person-role/data-access-person-role.repository'
import { PersonRoleController } from './person-role.controller'
import { PersonRoleRepository } from './person-role.repository'
import { PersonRoleService } from './person-role.service'

@Module({
  controllers: [PersonRoleController],
  providers: [
    PersonRoleService,
    { provide: PersonRoleRepository, useClass: DataAccessPersonRoleRepository },
  ],
})
export class PersonRoleModule {}
