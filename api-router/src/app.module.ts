import { Module } from '@nestjs/common'
import { HealthModule } from './health/health.module'
import { AuthModule } from './auth/auth.module'
import { AttendanceModule } from './attendance/attendance.module'
import { MockApiModule } from './mock-api/mock-api.module'
import { OrganizationModule } from './organization/organization.module'
import { CourseModule } from './course/course.module'
import { PersonModule } from './person/person.module'
import { TrendsModule } from './trends/trends.module'
import { AtempoSdkModule } from './shared/atempo-sdk.module'
import { isProductionPersistence } from './config/persistence.config'

// AuthService llama a afterAuth de atempo-sdk tras login, register y me.
// OrganizationModule, PersonModule, CourseModule, TrendsModule y AttendanceModule: controller → service → la misma instancia de SDK.

@Module({
  imports: [
    AtempoSdkModule,
    HealthModule,
    AuthModule,
    OrganizationModule,
    PersonModule,
    CourseModule,
    TrendsModule,
    // Las rutas de asistencia se montan siempre; en producción no dependen del mock.
    AttendanceModule,
    // El mock del panel nunca entra en producción, aunque API_MOCK esté activo.
    ...(process.env.API_MOCK === 'true' && !isProductionPersistence()
      ? [MockApiModule]
      : []),
  ],
})
export class AppModule {}
