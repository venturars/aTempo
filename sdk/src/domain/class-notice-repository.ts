import type { Result } from '../shared/result'
import type { ClassNotice } from './class-notice'

export type AddedClassNotice = {
  /** El aviso guardado con ese identificador, que puede ser uno anterior. */
  readonly notice: ClassNotice
  readonly created: boolean
}

/** Las listas van por fecha de clase descendente y, dentro de ella, por recepción descendente. */
export interface ClassNoticeRepository {
  add(notice: ClassNotice): Promise<Result<AddedClassNotice>>
  listByCourse(courseId: string): Promise<Result<readonly ClassNotice[]>>
  listByStudent(studentId: string): Promise<Result<readonly ClassNotice[]>>
}
