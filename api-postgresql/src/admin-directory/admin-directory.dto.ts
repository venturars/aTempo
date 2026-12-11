import { IsInt, IsObject, Max, Min } from 'class-validator'
import type { AdminDirectoryState } from './admin-directory.repository'

export class SaveAdminDirectoryDto {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER - 1)
  revision!: number

  @IsObject()
  state!: AdminDirectoryState
}
