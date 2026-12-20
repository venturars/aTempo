import { INestApplication } from '@nestjs/common'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import { createContractValidationPipe } from './contract/contract-validation.pipe'
import { ContractExceptionFilter } from './contract/contract-exception.filter'
import { configuredWebOrigin } from './shared/cookies'

export function configureApp(app: INestApplication): void {
  // Solo el origen web configurado puede usar credenciales (cookies); el resto no recibe CORS.
  app.enableCors({
    origin: configuredWebOrigin(),
    credentials: true,
    exposedHeaders: ['X-Signup-Recovery-Proof'],
  })
  // El histórico de una clase que envía POST /trends pasa de los 100 kB por defecto.
  const expressApp = app as NestExpressApplication
  expressApp.useBodyParser('json', { limit: '1mb' })
  app.useGlobalPipes(createContractValidationPipe())
  app.useGlobalFilters(new ContractExceptionFilter(app.getHttpAdapter()))

  const documentConfig = new DocumentBuilder()
    .setTitle('aTempo api-router')
    .setDescription(
      'REST entre los frontends y la SDK de lógica de negocio (futura carpeta sdk/).',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .build()

  const document = SwaggerModule.createDocument(app, documentConfig)
  SwaggerModule.setup('docs', app, document)
}
