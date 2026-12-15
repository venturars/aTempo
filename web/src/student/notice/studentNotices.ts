import { storageKeys } from '../../storageKeys'

export type NoticeKind = 'late' | 'absence'

// Un aviso tal como lo guarda el servidor.
export type StudentNotice = {
  id: string
  kind: NoticeKind
  date: string
  // «09:20» en un retraso. null en una ausencia.
  arrivalTime: string | null
  reason: string | null
  createdAt: string
}

export type NoticeSubmission = Omit<StudentNotice, 'createdAt'>

export const maxReasonLength = 500

// Los avisos que la web guardaba antes en el navegador se borran sin enviarlos ni enseñarlos.
export function removeLocalNotices(): void {
  try {
    localStorage.removeItem(storageKeys.notices)
  } catch {
    // Sin acceso al almacén local no hay avisos que la web pueda leer.
  }
}
