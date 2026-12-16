import { Global, Module } from '@nestjs/common'
import { AttendanceModule } from '../attendance/attendance.module'
import {
  MOCK_ATTENDANCE_SDK,
  MOCK_ROSTER,
} from '../attendance/mock-roster.token'
import { createDemoAttendanceSdk } from '../shared/atempo-sdk.module'
import { sampleStudents } from './sample-data'

// Mock del panel: el único elemento que depende de los datos de ejemplo. Solo se monta con
// API_MOCK=true fuera de producción. Su lista de alumnos sustituye al roster del directorio en
// las rutas de asistencia, que siguen montadas aunque este módulo no esté.
@Global()
@Module({
  imports: [AttendanceModule],
  providers: [
    { provide: MOCK_ROSTER, useFactory: sampleStudents },
    {
      provide: MOCK_ATTENDANCE_SDK,
      useFactory: createDemoAttendanceSdk,
    },
  ],
  exports: [MOCK_ROSTER, MOCK_ATTENDANCE_SDK],
})
export class MockApiModule {}
