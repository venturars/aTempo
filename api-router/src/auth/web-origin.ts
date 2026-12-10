import { ForbiddenException } from '@nestjs/common'
import { configuredWebOrigin } from '../shared/cookies'

// Un Origin igual al del portal web usa cookies; sin Origin, la petición es de Electron.
export function isWebOrigin(origin: string | undefined): boolean {
  return origin === configuredWebOrigin()
}

export function rejectForeignOrigin(origin: string | undefined): void {
  if (origin !== undefined && !isWebOrigin(origin)) {
    throw new ForbiddenException({ code: 'WEB_ORIGIN_NOT_ALLOWED' })
  }
}
