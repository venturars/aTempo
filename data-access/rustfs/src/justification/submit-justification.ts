import { insertJustification } from '../rustfs/store/justification'
import type {
  Justification,
  JustificationCreate,
} from '../shared/types/justification'
import { assertJustificationCreate } from '../shared/validation/justification'

export type SubmitJustificationInput = {
  justification: JustificationCreate
}

export type SubmitJustificationOutput = {
  justification: Justification
}

export async function submitJustification(
  input: SubmitJustificationInput,
): Promise<SubmitJustificationOutput> {
  const justification = assertJustificationCreate(input.justification)
  // Una sola petición: el PutObject lleva IfNoneMatch '*', así que RustFS no
  // sobrescribe una clave que ya existe (412 -> ConflictError) y avisa si falta
  // el bucket (NoSuchBucket -> PersistenceError). No hace falta mirar antes.
  return { justification: await insertJustification(justification) }
}
