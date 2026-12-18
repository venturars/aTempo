import { Global, Module } from '@nestjs/common'
import { AttendanceModule } from '../attendance/attendance.module'
import {
  MOCK_ATTENDANCE_SDK,
  MOCK_ROSTER,
} from '../attendance/mock-roster.token'
import { createDemoAttendanceSdk } from '../shared/atempo-sdk.module'
import { sampleStudents } from './sample-data'

// La demostración aporta su propio roster y almacenes. Montar el módulo no concede acceso.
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
