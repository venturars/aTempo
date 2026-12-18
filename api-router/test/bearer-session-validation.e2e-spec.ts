import {
  INestApplication,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { createSdk, ok, type Sdk } from 'atempo-sdk'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { IdentityProvider } from '../src/auth/identity-provider'
import { configureApp } from '../src/configure-app'
import { CourseService } from '../src/course/course.service'
import { OrganizationService } from '../src/organization/organization.service'
import { PersonService } from '../src/person/person.service'
import { ATEMPO_SDK } from '../src/shared/atempo-sdk.token'

type Method = 'get' | 'post' | 'patch' | 'delete'
type Route = { method: Method; path: string; body?: object }
const org = '00000000-0000-4000-8000-000000000001'
const course = '00000000-0000-4000-8000-000000000002'
const person = '00000000-0000-4000-8000-000000000003'
const session = '00000000-0000-4000-8000-000000000004'
const courses = `/organizations/${org}/courses`
const coursePath = `${courses}/${course}`
const sessions = `${coursePath}/sessions`
const sessionBody = {
  date: '2026-12-15',
  starts_at: '09:00',
  ends_at: '10:00',
  room: 'Aula 1',
}
const directoryRoutes: Route[] = [
  {
    method: 'post',
    path: '/organizations',
    body: {
      name: 'Academia',
      tax_id: 'B87654321',
      first_name: 'Eva',
      last_name: 'Martín',
      identification_document: '12345678A',
      email: 'admin@atempo.test',
    },
  },
  { method: 'get', path: `/organizations/${org}` },
  {
    method: 'patch',
    path: `/organizations/${org}`,
    body: { name: 'Academia nueva' },
  },
  {
    method: 'post',
    path: `/organizations/${org}/people`,
    body: {
      first_name: 'Eva',
      last_name: 'Martín',
      identification_document: '12345678A',
      email: 'eva@atempo.test',
      role: 'teacher',
    },
  },
  { method: 'get', path: `/organizations/${org}/people` },
  { method: 'get', path: `/people/${person}` },
  { method: 'patch', path: `/people/${person}`, body: { first_name: 'Eva' } },
  { method: 'delete', path: `/people/${person}` },
  {
    method: 'post',
    path: courses,
    body: {
      name: 'Inglés',
      acronym: 'ING',
      start_at: '2026-01-01T09:00:00.000Z',
      end_at: '2026-06-30T18:00:00.000Z',
      contract_address: '0x0000000000000000000000000000000000000001',
    },
  },
  { method: 'get', path: courses },
  { method: 'get', path: coursePath },
  { method: 'patch', path: coursePath, body: { name: 'Inglés B1' } },
  { method: 'delete', path: coursePath },
  { method: 'post', path: `${coursePath}/people`, body: { person_id: person } },
  { method: 'get', path: `${coursePath}/people` },
  { method: 'delete', path: `${coursePath}/people/${person}` },
  { method: 'get', path: `${coursePath}/students` },
]
const sessionRoutes: Route[] = [
  { method: 'get', path: sessions },
  { method: 'post', path: sessions, body: sessionBody },
  {
    method: 'post',
    path: `${sessions}/batch`,
    body: {
      dates: ['2026-12-15'],
      starts_at: '09:00',
      ends_at: '10:00',
      room: 'Aula 1',
    },
  },
  {
    method: 'patch',
    path: `${sessions}/${session}`,
    body: { ...sessionBody, version: 1 },
  },
  { method: 'delete', path: `${sessions}/${session}` },
]

describe.each([false, true])(
  'session checks with persistent directory=%s',
  (persistent) => {
    let app: INestApplication<App>
    let sdk: Sdk
    let operations: jest.SpyInstance[]
    const storage = {
      read: jest.fn(async () => ok({ revision: 0, state: null })),
      save: jest.fn(async () => ok(true)),
    }
    const verifyAccessToken = jest.fn(async (token: string) => {
      if (token === 'valid-token')
        return { email: 'admin@atempo.test', emailVerified: true }
      if (token === 'unavailable-token')
        throw new ServiceUnavailableException({ code: 'IDENTITY_UNAVAILABLE' })
      throw new UnauthorizedException({ code: 'INVALID_TOKEN' })
    })

    beforeAll(async () => {
      sdk = persistent ? createSdk({ adminState: storage }) : createSdk()
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(ATEMPO_SDK)
        .useValue(sdk)
        .overrideProvider(IdentityProvider)
        .useValue({ verifyAccessToken })
        .compile()
      app = module.createNestApplication<INestApplication<App>>()
      configureApp(app)
      await app.init()
      const organizations = app.get(OrganizationService)
      const people = app.get(PersonService)
      const coursesService = app.get(CourseService)
      operations = [
        jest.spyOn(organizations, 'create'),
        jest.spyOn(organizations, 'get'),
        jest.spyOn(organizations, 'patch'),
        jest.spyOn(people, 'invite'),
        jest.spyOn(people, 'list'),
        jest.spyOn(people, 'get'),
        jest.spyOn(people, 'patch'),
        jest.spyOn(people, 'remove'),
        jest.spyOn(coursesService, 'create'),
        jest.spyOn(coursesService, 'list'),
        jest.spyOn(coursesService, 'get'),
        jest.spyOn(coursesService, 'patch'),
        jest.spyOn(coursesService, 'remove'),
        jest.spyOn(coursesService, 'enroll'),
        jest.spyOn(coursesService, 'listPeople'),
        jest.spyOn(coursesService, 'unenroll'),
        jest.spyOn(coursesService, 'listStudents'),
        jest.spyOn(sdk, 'listScheduledSessions'),
        jest.spyOn(sdk, 'createScheduledSession'),
        jest.spyOn(sdk, 'createScheduledSessionBatch'),
        jest.spyOn(sdk, 'modifyScheduledSession'),
        jest.spyOn(sdk, 'removeScheduledSession'),
        jest.spyOn(sdk, 'getOrganizationDashboard'),
      ]
    })
    beforeEach(() => jest.clearAllMocks())
    afterAll(async () => {
      jest.restoreAllMocks()
      await app.close()
    })

    it.each([
      ...directoryRoutes,
      ...sessionRoutes,
      {
        method: 'get' as const,
        path: '/organization/dashboard?time_zone=Europe%2FMadrid',
      },
    ])(
      'rejects an invalid session for $method $path before accessing data',
      async ({ method, path, body }) => {
        const call = request(app.getHttpServer())
          [method](path)
          .set('Authorization', 'Bearer invalid-token')
        if (body) call.send(body)
        const response = await call.expect(401)
        expect(response.body.code).toBe('INVALID_TOKEN')
        for (const key of Object.keys(response.body))
          expect(['code', 'error', 'message', 'statusCode']).toContain(key)
        expect(verifyAccessToken).toHaveBeenCalledTimes(1)
        for (const operation of operations)
          expect(operation).not.toHaveBeenCalled()
        expect(storage.read).not.toHaveBeenCalled()
        expect(storage.save).not.toHaveBeenCalled()
      },
    )

    it('uses the authorization header before a valid cookie', async () => {
      await request(app.getHttpServer())
        .get(`/organizations/${org}`)
        .set('Authorization', 'Bearer invalid-token')
        .set('Cookie', 'atempo_access=valid-token')
        .expect(401)
      expect(verifyAccessToken).toHaveBeenCalledWith('invalid-token')
      for (const operation of operations)
        expect(operation).not.toHaveBeenCalled()
    })

    it('propagates identity provider unavailability before accessing data', async () => {
      await request(app.getHttpServer())
        .get(`/organizations/${org}`)
        .set('Authorization', 'Bearer unavailable-token')
        .expect(503)
      for (const operation of operations)
        expect(operation).not.toHaveBeenCalled()
    })
  },
)
