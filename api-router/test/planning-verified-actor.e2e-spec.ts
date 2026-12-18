import {
  INestApplication,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  AppError,
  createSdk,
  err,
  ok,
  type AfterAuthValue,
  type Person,
  type Result,
} from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { PlanningService } from '../src/course/planning.service'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'
import { configuredWebOrigin } from '../src/shared/cookies'

const org = '00000000-0000-4000-8000-000000000001'
const otherOrg = '00000000-0000-4000-8000-000000000002'
const courseId = '00000000-0000-4000-8000-000000000003'
const teacherId = '00000000-0000-4000-8000-000000000004'
const admin = 'admin@atempo.test'
const secondAdmin = 'second@atempo.test'
const teacher = 'teacher@atempo.test'
const foreignAdmin = 'foreign@atempo.test'
const courses = `/organizations/${org}/courses`
const planningCourse = {
  id: courseId,
  organizationId: org,
  name: 'Course',
  teacherId,
  studentIds: [],
  version: 1,
}
const courseFields = { name: 'Course', teacher_id: teacherId, student_ids: [] }
type Method = 'get' | 'post' | 'patch' | 'delete'
type Operation =
  | 'listPlanningCourses'
  | 'getPlanningCourse'
  | 'createPlanningCourse'
  | 'modifyPlanningCourse'
  | 'removePlanningCourse'
const courseRoutes: {
  method: Method
  path: string
  operation: Operation
  body?: object
  status: number
}[] = [
  {
    method: 'get',
    path: `${courses}?view=planning`,
    operation: 'listPlanningCourses',
    status: 200,
  },
  {
    method: 'get',
    path: `${courses}/${courseId}?view=planning`,
    operation: 'getPlanningCourse',
    status: 200,
  },
  {
    method: 'post',
    path: `${courses}?view=planning`,
    operation: 'createPlanningCourse',
    body: courseFields,
    status: 201,
  },
  {
    method: 'patch',
    path: `${courses}/${courseId}?view=planning`,
    operation: 'modifyPlanningCourse',
    body: { ...courseFields, version: 1 },
    status: 200,
  },
  {
    method: 'delete',
    path: `${courses}/${courseId}?view=planning`,
    operation: 'removePlanningCourse',
    status: 204,
  },
]
function directoryPerson(email: string): Person {
  const personNumber =
    [admin, secondAdmin, teacher, foreignAdmin].indexOf(email) + 5
  return {
    id: `00000000-0000-4000-8000-${String(personNumber).padStart(12, '0')}`,
    organizationId: email === foreignAdmin ? otherOrg : org,
    firstName: 'Test',
    lastName: 'User',
    identificationDocument: '12345678A',
    email,
    birthDate: null,
    phone: null,
    roles: email === teacher ? ['teacher'] : ['organization_admin'],
    invitationStatus: 'active',
  }
}

describe.each([false, true])(
  'planning actor with persistent directory=%s',
  (persistent) => {
    let app: INestApplication<App>
    const verifyAccessToken = jest.fn(async (token: string) => {
      if (token === 'unavailable')
        throw new ServiceUnavailableException({
          code: 'AUTH_PROVIDER_UNAVAILABLE',
        })
      if (![admin, secondAdmin, teacher, foreignAdmin].includes(token))
        throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
      return { email: token, emailVerified: true }
    })
    const afterAuth = jest.fn(
      async ({ email }: { email: string }): Promise<Result<AfterAuthValue>> =>
        ok({ email, person: directoryPerson(email) }),
    )
    const activateVerifiedPerson = jest.fn(
      async ({ email }: { email: string }): Promise<Result<AfterAuthValue>> =>
        ok({ email, person: directoryPerson(email) }),
    )
    const sdk = {
      ...createSdk(),
      usesPersistentDirectory: persistent,
      afterAuth,
      activateVerifiedPerson,
      listPlanningCourses: jest.fn(
        async (input: { organizationId: string; actorEmail: string }) => {
          expect(input.organizationId).toBe(org)
          return ok([planningCourse])
        },
      ),
      getPlanningCourse: jest.fn(async () => ok(planningCourse)),
      createPlanningCourse: jest.fn(async () => ok(planningCourse)),
      modifyPlanningCourse: jest.fn(async () => ok(planningCourse)),
      removePlanningCourse: jest.fn(async () => ok(undefined)),
      listScheduledSessions: jest.fn(async () => ok([])),
    }
    beforeAll(async () => {
      for (const email of [admin, secondAdmin, teacher, foreignAdmin]) {
        await sdk.persons.save(directoryPerson(email))
      }
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(ATEMPO_SDK)
        .useValue(sdk)
        .overrideProvider(IdentityProvider)
        .useValue({ verifyAccessToken })
        .compile()
      app = module.createNestApplication<INestApplication<App>>()
      configureApp(app)
      await app.init()
    })
    beforeEach(() => jest.clearAllMocks())
    afterAll(async () => app.close())

    it.each(courseRoutes)(
      'verifies once and passes the actor for $method $path',
      async ({ method, path, operation, body, status }) => {
        const call = request(app.getHttpServer())
          [method](path)
          .set('Authorization', `Bearer ${admin}`)
        if (body) call.send(body)
        const response = await call.expect(status)
        expect(verifyAccessToken).toHaveBeenCalledTimes(1)
        expect(verifyAccessToken).toHaveBeenCalledWith(admin)
        expect(sdk[operation]).toHaveBeenCalledTimes(1)
        expect(sdk[operation]).toHaveBeenCalledWith(
          expect.objectContaining({ organizationId: org, actorEmail: admin }),
        )
        if (status === 200)
          expect(response.body).toEqual(
            operation === 'listPlanningCourses'
              ? [expect.objectContaining({ id: courseId })]
              : expect.objectContaining({ id: courseId }),
          )
        if (persistent)
          expect(activateVerifiedPerson).toHaveBeenCalledWith({ email: admin })
      },
    )
    it('uses the cookie and keeps identities isolated across requests', async () => {
      await request(app.getHttpServer())
        .get(`${courses}?view=planning`)
        .set('Cookie', `atempo_access=${admin}`)
        .set('Origin', configuredWebOrigin())
        .expect(200)
      await request(app.getHttpServer())
        .get(`${courses}?view=planning&actorEmail=attacker@atempo.test`)
        .set('Authorization', `Bearer ${secondAdmin}`)
        .set('X-Actor-Email', 'attacker@atempo.test')
        .expect(200)
      expect(verifyAccessToken).toHaveBeenCalledTimes(2)
      expect(
        sdk.listPlanningCourses.mock.calls.map(([input]) => input.actorEmail),
      ).toEqual([admin, secondAdmin])
    })
    it('does not allow a valid cookie or supplied actor to override an invalid header', async () => {
      await request(app.getHttpServer())
        .get(`${courses}?view=planning&actorEmail=${admin}`)
        .set('Authorization', 'Bearer invalid')
        .set('Cookie', `atempo_access=${admin}`)
        .set('X-Actor-Email', admin)
        .expect(401)
        .expect(({ body }) => expect(body.code).toBe('INVALID_TOKEN'))
      expect(verifyAccessToken).toHaveBeenCalledTimes(1)
      expect(verifyAccessToken).toHaveBeenCalledWith('invalid')
      expect(sdk.listPlanningCourses).not.toHaveBeenCalled()
    })
    it('rejects a cookie from an untrusted origin before accessing data', async () => {
      await request(app.getHttpServer())
        .get(`${courses}?view=planning`)
        .set('Cookie', `atempo_access=${admin}`)
        .set('Origin', 'https://untrusted.example')
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('WEB_ORIGIN_NOT_ALLOWED'))
      expect(verifyAccessToken).not.toHaveBeenCalled()
      expect(sdk.listPlanningCourses).not.toHaveBeenCalled()
    })
    it('verifies separately for session routes without the directory guard', async () => {
      const path = `${courses}/${courseId}/sessions`
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${admin}`)
        .expect(200)
      expect(verifyAccessToken).toHaveBeenCalledTimes(1)
      expect(sdk.listScheduledSessions).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: org,
          courseId,
          actorEmail: admin,
        }),
      )
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', 'Bearer invalid')
        .expect(401)
      expect(verifyAccessToken).toHaveBeenCalledTimes(2)
      expect(sdk.listScheduledSessions).toHaveBeenCalledTimes(1)
    })

    it('verifies credentials for direct service calls without guard context', async () => {
      const planning = app.get(PlanningService)
      await planning.listCourses(org, {
        headers: { authorization: `Bearer ${admin}` },
      })
      expect(verifyAccessToken).toHaveBeenCalledTimes(1)
      expect(sdk.listPlanningCourses).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: org, actorEmail: admin }),
      )
      await expect(
        planning.listCourses(org, {
          headers: { authorization: 'Bearer invalid' },
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException)
      expect(sdk.listPlanningCourses).toHaveBeenCalledTimes(1)
    })

    it('keeps actors isolated between concurrent requests', async () => {
      await Promise.all(
        [admin, secondAdmin].map((email) =>
          request(app.getHttpServer())
            .get(`${courses}?view=planning`)
            .set('Authorization', `Bearer ${email}`)
            .expect(200),
        ),
      )
      expect(verifyAccessToken).toHaveBeenCalledTimes(2)
      expect(
        sdk.listPlanningCourses.mock.calls.map(([input]) => input.actorEmail),
      ).toEqual(expect.arrayContaining([admin, secondAdmin]))
    })
    it('preserves identity provider errors and does not access planning', async () => {
      await request(app.getHttpServer())
        .get(`${courses}?view=planning`)
        .set('Authorization', 'Bearer unavailable')
        .expect(503)
        .expect(({ body }) =>
          expect(body.code).toBe('AUTH_PROVIDER_UNAVAILABLE'),
        )
      expect(sdk.listPlanningCourses).not.toHaveBeenCalled()
    })
    it.each([teacher, foreignAdmin])(
      'preserves role and organization checks for %s',
      async (email) => {
        await request(app.getHttpServer())
          .get(`${courses}?view=planning`)
          .set('Authorization', `Bearer ${email}`)
          .expect(403)
          .expect(({ body }) => expect(body.code).toBe('FORBIDDEN'))
        expect(verifyAccessToken).toHaveBeenCalledTimes(1)
        expect(sdk.listPlanningCourses).not.toHaveBeenCalled()
      },
    )
    if (persistent) {
      it('preserves directory unavailability', async () => {
        activateVerifiedPerson.mockResolvedValueOnce(
          err(new AppError('PERSISTENCE', 'unavailable')),
        )
        await request(app.getHttpServer())
          .get(`${courses}?view=planning`)
          .set('Authorization', `Bearer ${admin}`)
          .expect(503)
          .expect(({ body }) =>
            expect(body.code).toBe('POSTGRES_API_UNAVAILABLE'),
          )
        expect(sdk.listPlanningCourses).not.toHaveBeenCalled()
      })
    }
  },
)
