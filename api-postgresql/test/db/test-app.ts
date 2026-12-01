import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { App } from 'supertest/types'
import { AppModule } from '../../src/app.module'
import { configureApp } from '../../src/configure-app'

/** La aplicación entera. Llama antes a useTestDatabase(). */
export async function startApp(): Promise<INestApplication<App>> {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  const app: INestApplication<App> = moduleFixture.createNestApplication()
  configureApp(app)
  await app.init()
  return app
}
