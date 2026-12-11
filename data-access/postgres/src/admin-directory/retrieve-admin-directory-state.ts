import { query } from '../postgres/pool'

export type StoredAdminDirectory = {
  revision: number
  state: Record<string, unknown> | null
}

export async function retrieveAdminDirectoryState(): Promise<StoredAdminDirectory> {
  const { rows } = await query<{
    revision: string
    state: NonNullable<StoredAdminDirectory['state']>
  }>('SELECT revision, state FROM admin_directory_state WHERE singleton')
  const row = rows[0]
  return row
    ? { revision: Number(row.revision), state: row.state }
    : { revision: 0, state: null }
}
