import {
  BadRequestException,
  INestApplication,
  PayloadTooLargeException,
  ValidationPipe,
} from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'
import { json, type RequestHandler } from 'express'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import { DomainErrorFilter } from './domain-error.filter'

export function configureApp(app: INestApplication): void {
  const snapshotJson = json({ limit: '10mb' })
  // Un middleware con nombre propio conserva el parser estándar de Nest en las demás rutas.
  const parseSnapshot: RequestHandler = (request, response, next) => {
    snapshotJson(request, response, (error?: unknown) => {
      if (!error) return next()
      const tooLarge =
        typeof error === 'object' && 'status' in error && error.status === 413
      next(
        tooLarge ? new PayloadTooLargeException() : new BadRequestException(),
      )
    })
  }
  app.use('/internal/admin-directory-state', parseSnapshot)
  app.enableCors()
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  )

  const { httpAdapter } = app.get(HttpAdapterHost)
  app.useGlobalFilters(new DomainErrorFilter(httpAdapter))

  const documentConfig = new DocumentBuilder()
    .setTitle('aTempo api-postgresql')
    .setDescription(
      'Persistencia entre la SDK de lógica de negocio y PostgreSQL.',
    )
    .setVersion('1.0.0')
    .build()

  const document = SwaggerModule.createDocument(app, documentConfig)
  SwaggerModule.setup('docs', app, document)
}
