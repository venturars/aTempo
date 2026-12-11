// Si el alumno abre el enlace del QR sin la sesión abierta, primero tiene que entrar.
// Se guarda el código escaneado y, al terminar de entrar, se manda al servidor (POST /check-ins).
// El servidor acepta el código actual y el anterior: si el alumno tarda más en entrar, ve que el
// código ha caducado y escribe el que se ve en la pantalla de clase.
import { storageKeys } from '../../storageKeys'
import { useFlashStore } from '../flashStore'
import type { CheckInOutcome } from './checkInApi'

const pendingCheckInKey = storageKeys.pendingCheckIn

// Si tarda más que esto en entrar, el escaneo ya no cuenta.
const maxWaitMilliseconds = 10 * 60 * 1000

type PendingCheckIn = { code: string; scannedAt: number }
export type ScannerMode = 'scan' | 'code'
export type CheckInAttempt = PendingCheckIn & {
  scannerMode?: ScannerMode
  submission?: { email: string; generation: number; response: Promise<CheckInOutcome> }
}

// Los cambios de sesión pueden desmontar la pantalla mientras el servidor responde.
let activeAttempt: CheckInAttempt | null = null
let pendingInTab: PendingCheckIn | null = null
let consumedPending: PendingCheckIn | null = null

export function startCheckIn(code: string, scannedAt = Date.now()): CheckInAttempt {
  const pending = availablePending()
  activeAttempt = { code, scannedAt: firstScanTime(code, scannedAt, pending) }
  return activeAttempt
}

export function currentOrNewCheckIn(code: string): CheckInAttempt {
  if (activeAttempt?.code === code && activeAttempt.scannerMode === undefined) return activeAttempt
  return startCheckIn(code)
}

export function startScannerCheckIn(code: string, mode: ScannerMode): CheckInAttempt {
  const attempt = startCheckIn(code)
  attempt.scannerMode = mode
  return attempt
}

export function findScannerCheckIn(
  email: string | null,
  generation: number
): CheckInAttempt | null {
  if (activeAttempt?.scannerMode === undefined) return null
  const submission = activeAttempt.submission
  return submission?.email === email && submission.generation !== generation ? activeAttempt : null
}

export function isActiveCheckIn(attempt: CheckInAttempt): boolean {
  return activeAttempt === attempt
}

export function finishCheckIn(attempt = activeAttempt): void {
  if (activeAttempt === attempt) activeAttempt = null
}

export function discardCheckInOutside(pathname: string): void {
  const attemptPath =
    activeAttempt?.scannerMode === undefined ? '/student/check-in' : '/student/scan'
  if (pathname !== attemptPath && pathname !== `${attemptPath}/`) finishCheckIn()
}

export function discardScannerCheckInForOtherStudent(email: string | null): void {
  if (activeAttempt?.scannerMode !== undefined && activeAttempt.submission?.email !== email)
    finishCheckIn()
}

export function keepCheckInForLogin(attempt = activeAttempt): void {
  if (attempt === null || activeAttempt !== attempt) return
  activeAttempt = null
  const { code, scannedAt } = attempt
  pendingInTab = { code, scannedAt }
  try {
    pendingInTab.scannedAt = firstScanTime(code, scannedAt, readPending())
    localStorage.setItem(pendingCheckInKey, JSON.stringify(pendingInTab))
  } catch {
    // El intento sigue en esta pestaña aunque el almacén no responda.
  }
}

// El escaneo guardado, o null si no hay ninguno.
function readPending(): PendingCheckIn | null {
  const raw = localStorage.getItem(pendingCheckInKey)
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as Partial<PendingCheckIn>
    if (
      typeof parsed.code !== 'string' ||
      typeof parsed.scannedAt !== 'number' ||
      !Number.isFinite(parsed.scannedAt)
    )
      return null
    return { code: parsed.code, scannedAt: parsed.scannedAt }
  } catch {
    return null
  }
}

function availablePending(): PendingCheckIn | null {
  if (pendingInTab !== null) return pendingInTab
  try {
    const stored = readPending()
    return sameCheckIn(stored, consumedPending) ? null : stored
  } catch {
    return null
  }
}

function firstScanTime(code: string, scannedAt: number, pending: PendingCheckIn | null): number {
  return pending?.code === code ? Math.min(pending.scannedAt, scannedAt) : scannedAt
}

function sameCheckIn(left: PendingCheckIn | null, right: PendingCheckIn | null): boolean {
  return (
    left !== null &&
    right !== null &&
    left.code === right.code &&
    left.scannedAt === right.scannedAt
  )
}

// Hay un escaneo guardado y todavía cuenta.
export function hasPendingCheckIn(now = new Date()): boolean {
  const pending = availablePending()
  return pending !== null && now.getTime() - pending.scannedAt <= maxWaitMilliseconds
}

// Recupera el escaneo con su hora original una sola vez. Si ya no cuenta, avisa antes de salir.
export function takePendingCheckIn(now = new Date()): PendingCheckIn | null {
  const pending = availablePending()
  if (pending === null) return null
  try {
    if (sameCheckIn(readPending(), pending)) localStorage.removeItem(pendingCheckInKey)
  } catch {
    if (pendingInTab === null) return null
  }
  pendingInTab = null
  consumedPending = pending
  if (now.getTime() - pending.scannedAt > maxWaitMilliseconds) {
    useFlashStore.getState().showFlash({ key: 'checkIn.errors.scanTooOld' })
    return null
  }
  return pending
}
