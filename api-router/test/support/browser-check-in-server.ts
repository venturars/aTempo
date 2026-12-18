import { UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { createSdk } from '../../../sdk/src'
import { sampleTeacherEmail } from '../../src/attendance/class-template'
import { AuthService } from '../../src/auth/auth.service'
import { configureApp } from '../../src/configure-app'
import { MockApiModule } from '../../src/mock-api/mock-api.module'
import { ATEMPO_SDK } from '../../src/shared/atempo-sdk.token'
import { createTestTeacherSessionRepository } from './teacher-session-repository'

function testStudentEmail(bearer: string): string {
  if (bearer !== 'Bearer test-access') throw new UnauthorizedException()
  return 'ada.lopez@clase.test'
}

function testActorEmail(bearer: string): string {
  if (bearer === 'Bearer teacher') return sampleTeacherEmail
  return testStudentEmail(bearer)
}

// Servidor aislado de Playwright. Cada prueba tiene su propio reloj y repositorio.
async function start() {
  let now = Date.parse('2026-11-25T08:04:00Z')
  Date.now = () => now
  const moduleRef = await Test.createTestingModule({ imports: [MockApiModule] })
    .overrideProvider(ATEMPO_SDK)
    .useValue(
      createSdk({
        teacherSessionRepository: createTestTeacherSessionRepository(),
      }),
    )
    .overrideProvider(AuthService)
    .useValue({
      async getCheckInStudentEmail(bearer: string) {
        return testStudentEmail(bearer)
      },
      async verifyAccessToken(bearer: string) {
        return { email: testActorEmail(bearer), emailVerified: true }
      },
      async requireEmailOwnership(bearer: string) {
        return testActorEmail(bearer)
      },
      async getDirectoryEmail(bearer: string) {
        return testActorEmail(bearer)
      },
    })
    .compile()
  const app = moduleRef.createNestApplication()
  configureApp(app)
  app.getHttpAdapter().post('/test/expire-qr', (_request, response) => {
    now += 4 * 60_000
    response.sendStatus(204)
  })
  await app.listen(3000, '0.0.0.0')
}
void start()
