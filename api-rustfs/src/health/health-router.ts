import { Router, type Request, type Response } from 'express'

import { describeFailure } from '../shared/describe-error'
import type { HealthResponse } from './health-response'
import type { StorageCheck } from './storage-check'

export function createHealthRouter(checkStorage: StorageCheck): Router {
  const router = Router()

  router.get('/', async (_request: Request, response: Response) => {
    try {
      await checkStorage()
    } catch (error) {
      console.error(`health: RustFS no responde (${describeFailure(error)})`)
      const body: HealthResponse = { status: 'error' }
      response.status(503).json(body)
      return
    }

    const body: HealthResponse = { status: 'ok' }
    response.status(200).json(body)
  })

  return router
}
