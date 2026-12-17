import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { readInvitationSmtpConfig } from '../config/invitation-smtp.config'
import { INVITATION_MAILER } from './invitation-mailer'
import { InvitationSmtpMailer } from './invitation-smtp-mailer'
import { OrganizationPeopleController } from './organization-people.controller'
import { PersonController } from './person.controller'
import { PersonService } from './person.service'

@Module({
  imports: [AuthModule],
  controllers: [OrganizationPeopleController, PersonController],
  providers: [
    PersonService,
    {
      provide: INVITATION_MAILER,
      useFactory: () => new InvitationSmtpMailer(readInvitationSmtpConfig()),
    },
  ],
})
export class PersonModule {}
