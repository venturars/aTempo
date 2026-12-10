const healthBodySchema = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ok', 'error'] },
  },
  required: ['status'],
} as const

export const openApiDocument = {
  openapi: '3.0.0',
  info: {
    title: 'aTempo api-rustfs',
    description:
      'Servicio HTTP de objetos en RustFS. Abre RustFS a través de data-access/rustfs. Hoy solo expone el health.',
    version: '1.0.0',
  },
  paths: {
    '/health': {
      get: {
        tags: ['health'],
        summary: 'Comprueba que RustFS responde y que el bucket existe',
        responses: {
          '200': {
            description: 'RustFS responde y el bucket existe',
            content: {
              'application/json': {
                schema: healthBodySchema,
                example: { status: 'ok' },
              },
            },
          },
          '503': {
            description:
              'RustFS no responde, falta el bucket o falta configuración',
            content: {
              'application/json': {
                schema: healthBodySchema,
                example: { status: 'error' },
              },
            },
          },
        },
      },
    },
  },
} as const
