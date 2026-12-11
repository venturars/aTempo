// Si el alumno abre el enlace del QR sin la sesión abierta, primero tiene que entrar.
// Se guarda el código escaneado y, al terminar de entrar, se manda al servidor (POST /check-ins).
// El servidor acepta el código actual y el anterior: si el alumno tarda más en entrar, ve que el
// código ha caducado y escribe el que se ve en la pantalla de clase.
import { storageKeys } from '../../storageKeys'
import { useFlashStore } from '../flashStore'

const pendingCheckInKey = storageKeys.pendingCheckIn

// Si tarda más que esto en entrar, el escaneo ya no cuenta.
const maxWaitMilliseconds = 10 * 60 * 1000

type PendingCheckIn = { code: string; scannedAt: number }

export function rememberCheckIn(code: string, scannedAt: Date): void {
  try {
    const pending = { code, scannedAt: firstScanTime(code, scannedAt, readPending()) }
    localStorage.setItem(pendingCheckInKey, JSON.stringify(pending))
  } catch {
    // Si el almacén no responde, se conserva lo que ya hubiera guardado.
  }
}

// El escaneo guardado, o null si no hay ninguno.
function readPending(): PendingCheckIn | null {
  const raw = localStorage.getItem(pendingCheckInKey)
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as Partial<PendingCheckIn>
    if (typeof parsed.code !== 'string' || typeof parsed.scannedAt !== 'number') return null
    return { code: parsed.code, scannedAt: parsed.scannedAt }
  } catch {
    return null
  }
}

export function checkInScanTime(code: string, scannedAt = new Date()): Date {
  try {
    return new Date(firstScanTime(code, scannedAt, readPending()))
  } catch {
    return scannedAt
  }
}

function firstScanTime(code: string, scannedAt: Date, pending: PendingCheckIn | null): number {
  const current = scannedAt.getTime()
  return pending?.code === code ? Math.min(pending.scannedAt, current) : current
}

// Hay un escaneo guardado y todavía cuenta.
export function hasPendingCheckIn(now = new Date()): boolean {
  try {
    const pending = readPending()
    return pending !== null && now.getTime() - pending.scannedAt <= maxWaitMilliseconds
  } catch {
    return false
  }
}

// El código del escaneo guardado, que se borra al leerlo. Si ya no cuenta, avisa y devuelve null.
export function takePendingCheckIn(now = new Date()): string | null {
  let pending: PendingCheckIn | null
  try {
    pending = readPending()
    localStorage.removeItem(pendingCheckInKey)
  } catch {
    return null
  }
  if (pending === null) return null
  if (now.getTime() - pending.scannedAt > maxWaitMilliseconds) {
    useFlashStore.getState().showFlash({ key: 'checkIn.errors.scanTooOld' })
    return null
  }
  return pending.code
}
