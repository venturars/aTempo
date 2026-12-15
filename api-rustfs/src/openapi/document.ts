const healthBodySchema = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ok', 'error'] },
  },
  required: ['status'],
} as const

const binaryContent = {
  'application/pdf': { schema: { type: 'string', format: 'binary' } },
  '*/*': { schema: { type: 'string', format: 'binary' } },
} as const

const objectHeaders = {
  'Cache-Control': { schema: { type: 'string', enum: ['no-store'] } },
} as const

function errorResponse(
  description: string,
  code: string,
  headers = objectHeaders,
) {
  return {
    description,
    headers,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: { code: { type: 'string', enum: [code] } },
          required: ['code'],
        },
        example: { code },
      },
    },
  }
}

const unauthorizedHeaders = {
  ...objectHeaders,
  'WWW-Authenticate': { schema: { type: 'string', enum: ['Bearer'] } },
} as const

const objectErrorResponses = {
  '401': errorResponse(
    'Falta una credencial de servicio válida',
    'UNAUTHORIZED',
    unauthorizedHeaders,
  ),
  '500': errorResponse('Fallo interno inesperado', 'INTERNAL_ERROR'),
  '503': errorResponse(
    'Falta la credencial del servicio, RustFS no está disponible o venció el plazo de almacenamiento',
    'SERVICE_UNAVAILABLE',
  ),
} as const

export const openApiDocument = {
  openapi: '3.0.0',
  info: {
    title: 'aTempo api-rustfs',
    description:
      'Servicio HTTP interno de objetos en RustFS. El servidor llamante autentica a la persona, autoriza la acción sobre la ficha de asistencia y comprueba su vínculo con el UUID antes de delegar.',
    version: '1.0.0',
  },
  components: {
    securitySchemes: {
      serviceToken: {
        type: 'http',
        scheme: 'bearer',
        description:
          'Credencial del servidor llamante, configurada en ATEMPO_RUSTFS_SERVICE_TOKEN.',
      },
    },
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
    '/justifications/{document_id}': {
      parameters: [
        {
          name: 'document_id',
          in: 'path',
          required: true,
          description: 'UUID del justificante. Admite mayúsculas y minúsculas.',
          schema: { type: 'string', format: 'uuid' },
        },
      ],
      put: {
        tags: ['justifications'],
        summary: 'Crea un justificante',
        security: [{ serviceToken: [] }],
        parameters: [
          {
            name: 'Content-Encoding',
            in: 'header',
            schema: { type: 'string', enum: ['identity'] },
          },
        ],
        requestBody: {
          description:
            'Bytes del archivo, de 1 a 10 MiB de máximo (10 485 760 bytes). Indica su MIME concreto en Content-Type, por ejemplo application/pdf.',
          required: true,
          content: binaryContent,
        },
        responses: {
          ...objectErrorResponses,
          '201': {
            description: 'Justificante creado',
            headers: {
              ...objectHeaders,
              Location: {
                description: 'Ruta del justificante con el UUID en minúsculas.',
                schema: { type: 'string' },
              },
            },
          },
          '400': errorResponse(
            'UUID inválido o cuerpo vacío o inválido',
            'VALIDATION_FAILED',
          ),
          '409': errorResponse(
            'Ya existe un justificante para este UUID',
            'JUSTIFICATION_ALREADY_EXISTS',
          ),
          '413': errorResponse(
            'El cuerpo supera los 10 MiB',
            'PAYLOAD_TOO_LARGE',
          ),
          '415': errorResponse(
            'MIME ausente, inválido o comodín, o codificación no admitida',
            'UNSUPPORTED_MEDIA_TYPE',
          ),
        },
      },
      get: {
        tags: ['justifications'],
        summary: 'Descarga un justificante',
        security: [{ serviceToken: [] }],
        responses: {
          ...objectErrorResponses,
          '200': {
            description:
              'Bytes originales del justificante con el MIME almacenado',
            headers: {
              ...objectHeaders,
              'Content-Disposition': {
                schema: { type: 'string', enum: ['attachment'] },
              },
              'X-Content-Type-Options': {
                schema: { type: 'string', enum: ['nosniff'] },
              },
            },
            content: binaryContent,
          },
          '400': errorResponse('UUID inválido', 'VALIDATION_FAILED'),
          '404': errorResponse(
            'No existe un justificante para este UUID',
            'JUSTIFICATION_NOT_FOUND',
          ),
        },
      },
    },
  },
} as const
