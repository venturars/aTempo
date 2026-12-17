import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { AtempoSdkModule } from '../shared/atempo-sdk.module'
import { AttendanceService } from './attendance.service'
import { CheckInsController } from './check-ins.controller'
import { CourseNoticesController } from './course-notices.controller'
import { CoursesController } from './courses.controller'
import { SessionsController } from './sessions.controller'
import { StudentAttendancesController } from './student-attendances.controller'
import { StudentNoticesController } from './student-notices.controller'
import { TeacherAttendanceGuard } from './teacher-attendance.guard'

// Rutas de la pestaña Hoy, el fichaje y el historial del alumno. Se montan siempre: en producción
// leen y escriben la SDK persistente, y el roster sale del directorio de Neon.
@Module({
  imports: [AtempoSdkModule, AuthModule],
  controllers: [
    SessionsController,
    CoursesController,
    CheckInsController,
    StudentAttendancesController,
    StudentNoticesController,
    CourseNoticesController,
  ],
  providers: [AttendanceService, TeacherAttendanceGuard],
})
export class AttendanceModule {}
