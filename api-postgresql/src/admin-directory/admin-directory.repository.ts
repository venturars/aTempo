export type AdminDirectoryState = Record<string, unknown>
export type StoredAdminDirectory = {
  revision: number
  state: AdminDirectoryState | null
}
export type SaveAdminDirectoryState = {
  revision: number
  state: AdminDirectoryState
}
export type AdminDirectoryChanges = {
  upserts?: Record<string, unknown[]>
  deletes?: Record<string, string[] | { courseId: string; personId: string }[]>
  deleteByParent?: {
    enrollmentsByCourse?: string[]
    enrollmentsByPerson?: string[]
    sessionsByCourse?: string[]
    planningStudents?: { organizationId: string; personId: string }[]
  }
  sessionBatch?: {
    courseId: string
    organizationId: string
    startsAt: string
    endsAt: string
    room: string
    version?: number
    sessions: { id: string; date: string }[]
  }
}
export type PatchAdminDirectoryState = {
  revision: number
  changes: AdminDirectoryChanges
}

export abstract class AdminDirectoryRepository {
  abstract read(extended: boolean): Promise<StoredAdminDirectory>
  abstract save(input: SaveAdminDirectoryState): Promise<boolean>
  abstract patch(input: PatchAdminDirectoryState): Promise<boolean>
}
