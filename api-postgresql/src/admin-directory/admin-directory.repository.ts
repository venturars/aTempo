export type AdminDirectoryState = Record<string, unknown>
export type StoredAdminDirectory = {
  revision: number
  state: AdminDirectoryState | null
}
export type SaveAdminDirectoryState = {
  revision: number
  state: AdminDirectoryState
}

export abstract class AdminDirectoryRepository {
  abstract read(): Promise<StoredAdminDirectory>
  abstract save(input: SaveAdminDirectoryState): Promise<boolean>
}
