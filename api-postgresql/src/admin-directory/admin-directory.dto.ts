import { IsInt, IsObject, Max, Min } from 'class-validator'
import type {
  AdminDirectoryChanges,
  AdminDirectoryState,
} from './admin-directory.repository'

class AdminDirectoryRevisionDto {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER - 1)
  revision!: number
}

export class SaveAdminDirectoryDto extends AdminDirectoryRevisionDto {
  @IsObject()
  state!: AdminDirectoryState
}

export class PatchAdminDirectoryDto extends AdminDirectoryRevisionDto {
  @IsObject()
  changes!: AdminDirectoryChanges
}
