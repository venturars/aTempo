import { readFileSync } from 'node:fs'
import { validateStudentSiteForRelease } from './release-config.mjs'

const config = JSON.parse(readFileSync(new URL('../src/main/routerConfig.json', import.meta.url)))
try {
  validateStudentSiteForRelease(config.apiRouterUrl, process.env.VITE_STUDENT_SITE_URL)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
