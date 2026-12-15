import { Global, Module } from '@nestjs/common'
import { AttendanceModule } from '../attendance/attendance.module'
import { MOCK_ROSTER } from '../attendance/mock-roster.token'
import { sampleStudents } from './sample-data'

// Mock del panel: el único elemento que depende de los datos de ejemplo. Solo se monta con
// API_MOCK=true fuera de producción. Su lista de alumnos sustituye al roster del directorio en
// las rutas de asistencia, que siguen montadas aunque este módulo no esté.
@Global()
@Module({
  imports: [AttendanceModule],
  providers: [{ provide: MOCK_ROSTER, useFactory: sampleStudents }],
  exports: [MOCK_ROSTER],
})
export class MockApiModule {}
