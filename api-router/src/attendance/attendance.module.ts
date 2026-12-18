import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { AtempoSdkModule } from '../shared/atempo-sdk.module'
import { AttendanceService } from './attendance.service'
import {
  DemoAttendanceAccess,
  DemoAttendanceGuard,
  DemoCheckInGuard,
  DemoStudentAttendanceGuard,
  ScopedTeacherAttendanceGuard,
} from './demo-attendance.guard'
import { CheckInsController } from './check-ins.controller'
import { CourseNoticesController } from './course-notices.controller'
import { CoursesController } from './courses.controller'
import { SessionsController } from './sessions.controller'
import { StudentAttendancesController } from './student-attendances.controller'
import { StudentNoticesController } from './student-notices.controller'
import { TeacherAttendanceGuard } from './teacher-attendance.guard'

// Contrato de la clase de ejemplo, con acceso solo desde la demostración aislada.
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
  providers: [
    AttendanceService,
    DemoAttendanceAccess,
    DemoAttendanceGuard,
    DemoStudentAttendanceGuard,
    ScopedTeacherAttendanceGuard,
    DemoCheckInGuard,
    TeacherAttendanceGuard,
  ],
})
export class AttendanceModule {}
