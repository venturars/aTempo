import request from 'supertest'
import type { App } from 'supertest/types'

import { createApp } from '../src/create-app'

describe('Swagger (e2e)', () => {
  const serviceToken = 'fixture-rustfs-swagger'
  const app = createApp(undefined, { serviceToken })
  const agent = request(app as unknown as App)

  it('GET /docs serves Swagger UI', async () => {
    await agent.get('/docs/').expect(200).expect('content-type', /html/)
  })

  it('GET /docs-json exposes OpenAPI with /health', async () => {
    const response = await agent.get('/docs-json').expect(200)

    expect(response.body.paths).toHaveProperty('/health')
  })

  it('GET /docs-json documents both authenticated binary operations', async () => {
    const response = await agent.get('/docs-json').expect(200)
    const document = response.body
    const path = document.paths['/justifications/{document_id}']
    const binary = { schema: { type: 'string', format: 'binary' } }

    expect(document.components.securitySchemes.serviceToken).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    })
    expect(response.text).not.toContain(serviceToken)
    expect(path.parameters).toContainEqual(
      expect.objectContaining({
        name: 'document_id',
        in: 'path',
        required: true,
        schema: { type: 'string', format: 'uuid' },
      }),
    )
    expect(path.put.security).toEqual([{ serviceToken: [] }])
    expect(path.get.security).toEqual([{ serviceToken: [] }])
    expect(path.put.requestBody).toMatchObject({
      required: true,
      description: expect.stringMatching(/10 MiB/),
      content: { 'application/pdf': binary, '*/*': binary },
    })
    expect(path.put.parameters).toContainEqual(
      expect.objectContaining({
        name: 'Content-Encoding',
        in: 'header',
        schema: { type: 'string', enum: ['identity'] },
      }),
    )
    expect(path.put.responses['201'].headers).toMatchObject({
      Location: { schema: { type: 'string' } },
      'Cache-Control': { schema: { enum: ['no-store'] } },
    })
    expect(path.get.responses['200']).toMatchObject({
      content: { 'application/pdf': binary, '*/*': binary },
      headers: {
        'Cache-Control': { schema: { enum: ['no-store'] } },
        'Content-Disposition': { schema: { enum: ['attachment'] } },
        'X-Content-Type-Options': { schema: { enum: ['nosniff'] } },
      },
    })
  })

  it.each([
    [
      'put',
      {
        409: 'JUSTIFICATION_ALREADY_EXISTS',
        413: 'PAYLOAD_TOO_LARGE',
        415: 'UNSUPPORTED_MEDIA_TYPE',
      },
    ],
    ['get', { 404: 'JUSTIFICATION_NOT_FOUND' }],
  ] as const)(
    'GET /docs-json documents the %s error responses',
    async (method, methodErrors) => {
      const response = await agent.get('/docs-json').expect(200)
      const { responses } =
        response.body.paths['/justifications/{document_id}'][method]
      const errorCodes = {
        ...methodErrors,
        400: 'VALIDATION_FAILED',
        401: 'UNAUTHORIZED',
        500: 'INTERNAL_ERROR',
        503: 'SERVICE_UNAVAILABLE',
      }

      for (const [status, code] of Object.entries(errorCodes)) {
        expect(responses[status]).toMatchObject({
          content: {
            'application/json': {
              schema: { properties: { code: { enum: [code] } } },
            },
          },
          headers: { 'Cache-Control': { schema: { enum: ['no-store'] } } },
        })
      }
      expect(responses['503'].description).toMatch(/plazo de almacenamiento/)
      expect(responses['401'].headers).toMatchObject({
        'WWW-Authenticate': { schema: { enum: ['Bearer'] } },
      })
    },
  )
})
