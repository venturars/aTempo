import { justificationKeyExists } from '../rustfs/store/justification'
import { assertUuid, normalizeUuid } from '../shared/validation/assert'

export type CheckDocumentIdTakenInput = {
  id: string
}

export type CheckDocumentIdTakenOutput = {
  taken: boolean
}

export async function checkDocumentIdTaken(
  input: CheckDocumentIdTakenInput,
): Promise<CheckDocumentIdTakenOutput> {
  const id = normalizeUuid(assertUuid(input.id, 'justification.id'))
  return { taken: await justificationKeyExists(id) }
}
