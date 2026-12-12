import type {
  AdminDirectoryState,
  AdminDirectoryStore,
} from '../domain/admin-directory-state'
import { AppError } from '../shared/app-error'
import { err, type Result } from '../shared/result'
import { calculateDirectoryChanges } from './admin-directory-changes'

type Operation<I, O> = (input: I) => Promise<Result<O>>

type AdminDirectoryWorkspace<Directory> = {
  directory: Directory
  snapshot: () => AdminDirectoryState
}

export function createAdminDirectoryRunner<Directory>(input: {
  store: AdminDirectoryStore
  open: (
    state: AdminDirectoryState | null,
  ) => Promise<AdminDirectoryWorkspace<Directory>>
}) {
  const { store, open } = input

  return {
    read<I, O>(
      select: (directory: Directory) => Operation<I, O>,
    ): Operation<I, O> {
      return async (command) => {
        const loaded = await store.read()
        if (!loaded.ok) return loaded
        const { directory } = await open(loaded.value.state)
        return select(directory)(command)
      }
    },
    mutate<I, O>(
      select: (directory: Directory) => Operation<I, O>,
    ): Operation<I, O> {
      return async (command) => {
        for (let attempt = 0; attempt < 5; attempt++) {
          const loaded = await store.read()
          if (!loaded.ok) return loaded
          const { directory, snapshot } = await open(loaded.value.state)
          const result = await select(directory)(command)
          if (!result.ok) return result
          const changes = calculateDirectoryChanges(
            loaded.value.state,
            snapshot(),
          )
          if (!Object.keys(changes).length) return result
          const committed = await store.save({
            revision: loaded.value.revision,
            changes,
          })
          if (!committed.ok) return committed
          if (committed.value) return result
        }
        return err(
          new AppError(
            'CONFLICT',
            'La administración cambió. Vuelve a intentarlo.',
          ),
        )
      }
    },
  }
}
