import { INestApplication } from '@nestjs/common'
import { Test, TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { App } from 'supertest/types'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/configure-app'

const webOrigin = 'https://atempo-web.example.test'

describe('CORS con credenciales (e2e)', () => {
  let app: INestApplication<App>
  let originalWebOrigin: string | undefined

  beforeEach(async () => {
    originalWebOrigin = process.env.ATEMPO_WEB_ORIGIN
    process.env.ATEMPO_WEB_ORIGIN = webOrigin
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()

    app = moduleFixture.createNestApplication()
    configureApp(app)
    await app.init()
  })

  afterEach(async () => {
    await app.close()
    if (originalWebOrigin === undefined) {
      delete process.env.ATEMPO_WEB_ORIGIN
    } else {
      process.env.ATEMPO_WEB_ORIGIN = originalWebOrigin
    }
  })

  it('acepta credenciales solo desde ATEMPO_WEB_ORIGIN', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', webOrigin)
      .expect(200)

    expect(response.headers['access-control-allow-origin']).toBe(webOrigin)
    expect(response.headers['access-control-allow-credentials']).toBe('true')
  })

  it('no devuelve CORS a otro origen', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'https://otro-sitio.example.test')
      .expect(200)

    // El navegador rechaza la respuesta si Access-Control-Allow-Origin no es su propio origen.
    expect(response.headers['access-control-allow-origin']).toBe(webOrigin)
    expect(response.headers['access-control-allow-origin']).not.toBe(
      'https://otro-sitio.example.test',
    )
  })
})
