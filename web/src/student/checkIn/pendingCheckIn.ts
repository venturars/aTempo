// El intento conserva el código, la sesión del QR y la cuenta que lo envió.
import { newCreationKey } from '../../shared/newCreationKey'
import { storageKeys } from '../../storageKeys'
import { codeForTarget, readCheckInTarget, type CheckInTarget } from '../classCode'
import { todayClass } from '../studentExample'
import { useFlashStore } from '../flashStore'
import type { CheckInOutcome } from './checkInApi'

const pendingCheckInKey = storageKeys.pendingCheckIn

// Si tarda más que esto en entrar, el escaneo ya no cuenta.
const maxWaitMilliseconds = 10 * 60 * 1000

export function isCheckInExpired(scannedAt: number, now = Date.now()): boolean {
  return now - scannedAt > maxWaitMilliseconds
}

function canRecoverReceipt(pending: PendingCheckIn): boolean {
  return pending.submittedBy !== undefined && pending.attemptId !== undefined
}

type PendingCheckIn = CheckInTarget & {
  scannedAt: number
  attemptId?: string
  submittedBy?: string
  scannerMode?: ScannerMode
  requiresFreshCode?: boolean
}
export type ScannerMode = 'scan' | 'code'
export type CheckInAttempt = PendingCheckIn & {
  attemptId: string
  rejected?: boolean
  submission?: { generation: number; response: Promise<CheckInOutcome> }
}

// Los cambios de sesión pueden desmontar la pantalla mientras el servidor responde.
let activeAttempt: CheckInAttempt | null = null
let pendingInTab: PendingCheckIn | null = null
let consumedPending: PendingCheckIn | null = null
let submittedInTab: PendingCheckIn[] = []
let submittedStorageUnavailable = false

export function startCheckIn(
  target: CheckInTarget,
  scannedAt = Date.now(),
  pending = availablePending()
): CheckInAttempt {
  const prior = sameTarget(pending, target) ? pending : null
  activeAttempt = {
    ...target,
    sessionId: prior?.submittedBy !== undefined ? prior.sessionId : target.sessionId,
    scannedAt: firstScanTime(target, scannedAt, prior),
    attemptId: prior?.attemptId ?? newCreationKey(),
    submittedBy: prior?.submittedBy,
    requiresFreshCode: prior?.requiresFreshCode
  }
  return activeAttempt
}

export function currentOrNewCheckIn(target: CheckInTarget, email: string | null): CheckInAttempt {
  if (
    activeAttempt?.scannerMode === undefined &&
    sameTarget(activeAttempt, target) &&
    activeAttempt !== null
  )
    return activeAttempt
  const saved = [...readSubmitted()].reverse().find((item) => sameTarget(item, target))
  const prior =
    saved?.scannerMode === undefined &&
    sameTarget(saved ?? null, target) &&
    (email === null || saved?.submittedBy === email)
      ? (saved ?? null)
      : availablePending()
  return startCheckIn(target, Date.now(), prior)
}

export function startScannerCheckIn(
  payload: string,
  mode: ScannerMode,
  email: string | null,
  sessionId?: string,
  fresh = false
): CheckInAttempt {
  const target = readCheckInTarget(payload, sessionId)
  const saved = [...readSubmitted()]
    .reverse()
    .find(
      (item) =>
        item.scannerMode !== undefined && item.submittedBy === email && sameTarget(item, target)
    )
  const prior =
    !fresh && saved?.scannerMode !== undefined && saved.submittedBy === email ? saved : null
  const attempt = startCheckIn(target, Date.now(), prior)
  attempt.scannerMode = mode
  return attempt
}

export function findScannerCheckIn(
  email: string | null,
  generation: number
): CheckInAttempt | null {
  if (activeAttempt?.scannerMode !== undefined && activeAttempt.submittedBy === email) {
    return !activeAttempt.rejected && activeAttempt.submission?.generation !== generation
      ? activeAttempt
      : null
  }
  const saved = [...readSubmitted()]
    .reverse()
    .find((item) => item.scannerMode !== undefined && item.submittedBy === email)
  if (saved?.scannerMode === undefined || saved.submittedBy !== email) return null
  const attempt = startCheckIn(saved, saved.scannedAt, saved)
  attempt.scannerMode = saved.scannerMode
  return attempt
}

export function rememberSubmittedCheckIn(attempt: CheckInAttempt): void {
  const { code, sessionId, scannedAt, attemptId, submittedBy, scannerMode } = attempt
  const submitted = {
    code,
    sessionId,
    scannedAt,
    attemptId,
    submittedBy,
    scannerMode
  }
  writeSubmitted([...readSubmitted().filter((item) => item.attemptId !== attemptId), submitted])
}

function writeSubmitted(items: PendingCheckIn[]): void {
  submittedInTab = items
  try {
    if (items.length === 0) sessionStorage.removeItem(storageKeys.submittedCheckIn)
    else sessionStorage.setItem(storageKeys.submittedCheckIn, JSON.stringify(items))
  } catch {
    submittedStorageUnavailable = true
    // El intento sigue en memoria si la pestaña no puede escribir en el almacén.
  }
}

export function forgetSubmittedCheckIn(attempt: PendingCheckIn): void {
  writeSubmitted(readSubmitted().filter((item) => item.attemptId !== attempt.attemptId))
}

// A POST 401 cannot have written attendance, even if logout already saved a copy.
export function requireFreshCodeAfterRejectedPost(attempt: CheckInAttempt): void {
  const submittedBy = attempt.submittedBy
  const matchesAttempt = (pending: PendingCheckIn | null): pending is PendingCheckIn =>
    pending !== null &&
    pending.attemptId === attempt.attemptId &&
    pending.submittedBy === submittedBy
  const requireFreshCode = (pending: PendingCheckIn): void => {
    pending.submittedBy = undefined
    pending.requiresFreshCode = true
  }
  forgetSubmittedCheckIn(attempt)
  if (matchesAttempt(pendingInTab)) requireFreshCode(pendingInTab)
  if (matchesAttempt(consumedPending)) requireFreshCode(consumedPending)
  if (matchesAttempt(activeAttempt)) {
    requireFreshCode(activeAttempt)
    activeAttempt.submission = undefined
  }
  try {
    const stored = readPending()
    if (matchesAttempt(stored)) {
      requireFreshCode(stored)
      localStorage.setItem(pendingCheckInKey, JSON.stringify(stored))
    }
  } catch {
    // The matching in-memory copy remains usable if storage is unavailable.
  }
  requireFreshCode(attempt)
}

function readSubmitted(): PendingCheckIn[] {
  if (submittedStorageUnavailable) return submittedInTab
  try {
    const raw = sessionStorage.getItem(storageKeys.submittedCheckIn)
    if (raw === null) return submittedInTab
    const parsed: unknown = JSON.parse(raw)
    const items = (Array.isArray(parsed) ? parsed : [parsed])
      .map((item) => readStoredCheckIn(JSON.stringify(item)))
      .filter((item): item is PendingCheckIn => item !== null)
    submittedInTab = items
    return items
  } catch {
    return submittedInTab
  }
}

export function submittedCheckInsFor(email: string): CheckInAttempt[] {
  return readSubmitted().filter(
    (item): item is CheckInAttempt => item.submittedBy === email && item.attemptId !== undefined
  )
}

export function isActiveCheckIn(attempt: CheckInAttempt): boolean {
  return activeAttempt === attempt
}

export function finishCheckIn(attempt = activeAttempt): void {
  if (activeAttempt === attempt) activeAttempt = null
}

export function discardCheckInOutside(pathname: string): void {
  if (activeAttempt === null) return
  const attemptPath =
    activeAttempt.scannerMode === undefined ? '/student/check-in' : '/student/scan'
  if (pathname !== attemptPath && pathname !== `${attemptPath}/`) {
    // La referencia del recibo sobrevive a la pantalla.
    finishCheckIn()
  }
}

export function rejectCheckIn(attempt: CheckInAttempt): void {
  if (attempt.submittedBy === undefined) forgetSubmittedCheckIn(attempt)
  if (isActiveCheckIn(attempt)) attempt.rejected = true
}

export function hasRejectedScannerCheckIn(): boolean {
  return activeAttempt?.scannerMode !== undefined && activeAttempt.rejected === true
}

export function discardCheckInsForOtherStudent(email: string | null): void {
  if (activeAttempt?.submittedBy !== undefined && activeAttempt.submittedBy !== email) {
    rejectCheckIn(activeAttempt)
  }
  const pending = availablePending()
  if (pending?.submittedBy !== undefined && pending.submittedBy !== email) {
    if (
      pending.attemptId !== undefined &&
      !readSubmitted().some((item) => item.attemptId === pending.attemptId)
    ) {
      writeSubmitted([...readSubmitted(), pending])
    }
    pendingInTab = null
    consumedPending = pending
    try {
      if (sameCheckIn(readPending(), pending)) localStorage.removeItem(pendingCheckInKey)
    } catch {
      // La referencia del recibo permanece en el almacén de esta pestaña.
    }
  }
}

export function keepCheckInForLogin(attempt = activeAttempt): void {
  if (attempt === null || activeAttempt !== attempt) return
  activeAttempt = null
  if (attempt.rejected) return
  const { code, sessionId, scannedAt, attemptId, submittedBy, requiresFreshCode } = attempt
  pendingInTab = {
    code,
    sessionId,
    scannedAt,
    attemptId,
    submittedBy,
    requiresFreshCode
  }
  try {
    pendingInTab.scannedAt = firstScanTime(pendingInTab, scannedAt, readPending())
    localStorage.setItem(pendingCheckInKey, JSON.stringify(pendingInTab))
  } catch {
    // El intento sigue en esta pestaña aunque el almacén no responda.
  }
}

// El escaneo guardado, o null si no hay ninguno.
function readPending(): PendingCheckIn | null {
  return readStoredCheckIn(localStorage.getItem(pendingCheckInKey))
}

function readStoredCheckIn(raw: string | null): PendingCheckIn | null {
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as Partial<PendingCheckIn>
    if (
      typeof parsed.code !== 'string' ||
      typeof parsed.scannedAt !== 'number' ||
      !Number.isFinite(parsed.scannedAt)
    )
      return null
    return {
      ...readCheckInTarget(
        parsed.code,
        typeof parsed.sessionId === 'string' ? parsed.sessionId : undefined
      ),
      scannerMode:
        parsed.scannerMode === 'scan' || parsed.scannerMode === 'code'
          ? parsed.scannerMode
          : undefined,
      scannedAt: parsed.scannedAt,
      attemptId: typeof parsed.attemptId === 'string' ? parsed.attemptId : undefined,
      submittedBy: typeof parsed.submittedBy === 'string' ? parsed.submittedBy : undefined,
      requiresFreshCode: parsed.requiresFreshCode === true ? true : undefined
    }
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

function sameTarget(left: CheckInTarget | null, right: CheckInTarget): boolean {
  if (
    left === null ||
    (left.sessionId !== undefined &&
      right.sessionId !== undefined &&
      left.sessionId !== right.sessionId)
  )
    return false
  if (left.code === right.code) return true
  const leftCode = codeForTarget(left, todayClass.id)
  return leftCode !== null && leftCode === codeForTarget(right, todayClass.id)
}

function firstScanTime(
  target: CheckInTarget,
  scannedAt: number,
  pending: PendingCheckIn | null
): number {
  return pending !== null && sameTarget(pending, target)
    ? Math.min(pending.scannedAt, scannedAt)
    : scannedAt
}

function sameCheckIn(left: PendingCheckIn | null, right: PendingCheckIn | null): boolean {
  return (
    left !== null &&
    right !== null &&
    sameTarget(left, right) &&
    left.scannedAt === right.scannedAt &&
    left.attemptId === right.attemptId
  )
}

// Hay un escaneo guardado y todavía cuenta.
export function hasPendingCheckIn(now = new Date()): boolean {
  const pending = availablePending()
  return (
    pending !== null &&
    (!isCheckInExpired(pending.scannedAt, now.getTime()) || canRecoverReceipt(pending))
  )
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
  if (isCheckInExpired(pending.scannedAt, now.getTime()) && !canRecoverReceipt(pending)) {
    useFlashStore.getState().showFlash({ key: 'checkIn.errors.scanTooOld' })
    return null
  }
  return pending
}
