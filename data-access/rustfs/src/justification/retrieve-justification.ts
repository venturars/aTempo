import { findJustificationById } from '../rustfs/store/justification'
import { assertUuid, normalizeUuid } from '../shared/validation/assert'
import type { Justification } from '../shared/types/justification'

export type RetrieveJustificationInput = {
  id: string
}

export type RetrieveJustificationOutput = {
  justification: Justification | null
}

export async function retrieveJustification(
  input: RetrieveJustificationInput,
): Promise<RetrieveJustificationOutput> {
  const id = normalizeUuid(assertUuid(input.id, 'justification.id'))
  return { justification: await findJustificationById(id) }
}
