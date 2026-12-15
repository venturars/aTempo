import {
  assertUuid,
  check,
  normalizeUuid,
  retrieveJustification,
  submitJustification,
} from '@atempo/data-access-rustfs'
import express, { type Express } from 'express'

import { configureSwagger } from './configure-app'
import { createHealthRouter } from './health/health-router'
import type { StorageCheck } from './health/storage-check'
import type { JustificationStorage } from './justifications/justification-storage'
import { createJustificationsRouter } from './justifications/justifications-router'

type JustificationOptions = {
  storage?: JustificationStorage
  serviceToken?: string
}

/** Pregunta a RustFS a través de data-access/rustfs. */
async function checkRustfs(): Promise<void> {
  await check()
}

export function createApp(
  checkStorage: StorageCheck = checkRustfs,
  {
    storage = { submitJustification, retrieveJustification },
    serviceToken,
  }: JustificationOptions = {},
): Express {
  const app = express()

  app.use('/health', createHealthRouter(checkStorage))
  app.use(
    '/justifications',
    createJustificationsRouter({
      storage,
      serviceToken,
      normalizeDocumentId: (id) =>
        normalizeUuid(assertUuid(id, 'justification.document_id')),
    }),
  )
  configureSwagger(app)

  return app
}
