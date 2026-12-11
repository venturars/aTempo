import { check } from '@atempo/data-access-rustfs'
import express, { type Express } from 'express'

import { configureSwagger } from './configure-app'
import { createHealthRouter } from './health/health-router'
import type { StorageCheck } from './health/storage-check'

/** Pregunta a RustFS a través de data-access/rustfs. */
async function checkRustfs(): Promise<void> {
  await check()
}

export function createApp(checkStorage: StorageCheck = checkRustfs): Express {
  const app = express()

  app.use('/health', createHealthRouter(checkStorage))
  configureSwagger(app)

  return app
}
