import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { OrganizationPeopleController } from './organization-people.controller'
import { PersonController } from './person.controller'
import { PersonService } from './person.service'

@Module({
  imports: [AuthModule],
  controllers: [OrganizationPeopleController, PersonController],
  providers: [PersonService],
})
export class PersonModule {}
