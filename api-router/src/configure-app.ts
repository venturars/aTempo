import { INestApplication } from '@nestjs/common'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import { createContractValidationPipe } from './contract/contract-validation.pipe'
import { ContractExceptionFilter } from './contract/contract-exception.filter'

export function configureApp(app: INestApplication): void {
  app.enableCors()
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
