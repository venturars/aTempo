import { query } from '../postgres/pool'

export type SaveAdminDirectoryState = {
  revision: number
  state: Record<string, unknown>
}

export async function saveAdminDirectoryState(
  input: SaveAdminDirectoryState,
): Promise<boolean> {
  const state = JSON.stringify(input.state)
  const answer =
    input.revision === 0
      ? await query(
          'INSERT INTO admin_directory_state (revision, state) VALUES (1, $1::jsonb) ON CONFLICT DO NOTHING',
          [state],
        )
      : await query(
          'UPDATE admin_directory_state SET revision = revision + 1, state = $1::jsonb WHERE singleton AND revision = $2::bigint',
          [state, input.revision],
        )
  return answer.rowCount === 1
}
