import { useEffect, useMemo, useRef, useState } from 'react'
import { encode } from 'uqr'
import { useText } from '../lang/useText'
import { checkInUrlFor } from './classCode'
import { studentSiteUrl } from './studentSite'

// Un trazo por módulo oscuro. Así el SVG pesa poco aunque el QR sea grande.
function modulesPath(data: boolean[][]): string {
  return data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('')
}

const renewRetryDelay = 5000

export function SessionQr({
  code,
  sessionId,
  expiresAt,
  onExpire,
  showQr = true
}: {
  code: string | null
  sessionId?: string
  expiresAt: string | null
  onExpire: () => Promise<boolean>
  showQr?: boolean
}): React.JSX.Element {
  const t = useText()
  const [now, setNow] = useState(() => Date.now())
  const renewing = useRef(false)
  const lastRenewal = useRef(0)
  const expiry = expiresAt === null ? 0 : Date.parse(expiresAt)

  useEffect(() => {
    const refresh = (): void => setNow(Date.now())
    const interval = window.setInterval(refresh, 1000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [expiresAt])

  const expired = code === null || now >= expiry
  useEffect(() => {
    if (!expired || renewing.current || now - lastRenewal.current < renewRetryDelay) {
      return
    }
    renewing.current = true
    lastRenewal.current = now
    void onExpire().then((requested) => {
      renewing.current = false
      if (!requested) {
        lastRenewal.current = 0
      }
    })
  }, [expired, now, onExpire])

  const seconds = Math.min(30, Math.max(1, Math.ceil((expiry - now) / 1000)))
  const visibleCode = sessionId !== undefined && expired ? null : code
  const qr = useMemo(
    () =>
      !showQr || visibleCode === null
        ? null
        : encode(checkInUrlFor(studentSiteUrl, visibleCode, sessionId), { ecc: 'M', border: 2 }),
    [sessionId, showQr, visibleCode]
  )

  return (
    <div className="flex w-72 max-w-full flex-col items-center gap-3">
      {showQr &&
        (qr === null ? (
          <div className="aspect-square w-full rounded-box bg-base-200" />
        ) : (
          <svg
            viewBox={`0 0 ${qr.size} ${qr.size}`}
            className="class-qr aspect-square w-full rounded-box"
            shapeRendering="crispEdges"
            role="img"
            aria-label={t('panel.qr.label')}
          >
            <path d={modulesPath(qr.data)} fill="currentColor" />
          </svg>
        ))}
      {visibleCode === null ? (
        <p className="text-sm">{t('panel.qr.requesting')}</p>
      ) : (
        <>
          <p className="pl-[0.3em] text-3xl font-semibold tracking-[0.3em] tabular-nums">
            {visibleCode}
          </p>
          <p className="text-sm text-base-content/60">
            {t('panel.qr.changesIn', { count: seconds })}
          </p>
        </>
      )}
    </div>
  )
}
