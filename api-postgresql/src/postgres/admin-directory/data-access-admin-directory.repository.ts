import {
  patchAdminDirectoryState,
  retrieveAdminDirectoryState,
  saveAdminDirectoryState,
} from '@atempo/data-access-postgres'
import {
  AdminDirectoryRepository,
  type PatchAdminDirectoryState,
  type SaveAdminDirectoryState,
} from '../../admin-directory/admin-directory.repository'

export class DataAccessAdminDirectoryRepository extends AdminDirectoryRepository {
  read(extended: boolean) {
    return retrieveAdminDirectoryState(extended)
  }

  save(input: SaveAdminDirectoryState) {
    return saveAdminDirectoryState(input)
  }

  patch(input: PatchAdminDirectoryState) {
    return patchAdminDirectoryState(input)
  }
}
