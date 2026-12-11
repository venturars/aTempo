import {
  retrieveAdminDirectoryState,
  saveAdminDirectoryState,
} from '@atempo/data-access-postgres'
import {
  AdminDirectoryRepository,
  type SaveAdminDirectoryState,
} from '../../admin-directory/admin-directory.repository'

export class DataAccessAdminDirectoryRepository extends AdminDirectoryRepository {
  read() {
    return retrieveAdminDirectoryState()
  }

  save(input: SaveAdminDirectoryState) {
    return saveAdminDirectoryState(input)
  }
}
