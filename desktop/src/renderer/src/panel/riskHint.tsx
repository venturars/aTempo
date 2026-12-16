import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Badge, type BadgeLook } from 'atempo-ui'
import { useText } from '../lang/useText'
import { usePanelStore } from './panelStore'
import { studentRisk } from './roster'

// Las props del Badge de cada riesgo: se pasan con `<Badge {...riskBadge[tone]}>`.
const riskBadge = {
  warning: { variant: 'soft', size: 'sm', tone: 'warning' },
  info: { variant: 'soft', size: 'sm', tone: 'info' }
} as const satisfies Record<string, BadgeLook>

export function RiskHint({ name }: { name: string }): React.JSX.Element | null {
  useText()
  const sessionMarks = usePanelStore((state) => state.sessionMarks)
  const risk = studentRisk(name, sessionMarks)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const tooltipId = useId()
  const hovered = useRef(false)
  const focused = useRef(false)
  const openOnPointerDown = useRef(false)
  const [box, setBox] = useState<{
    top: number | null
    bottom: number | null
    left: number
  } | null>(null)
  const isOpen = box !== null && risk !== null

  useEffect(() => {
    if (!isOpen) return

    function close(): void {
      setBox(null)
    }

    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }

    document.addEventListener('keydown', closeOnEscape, true)
    // El aviso es fijo: al mover la lista no debe quedar sobre otra fila.
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('keydown', closeOnEscape, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [isOpen])

  if (risk === null) {
    return null
  }

  function place(): void {
    const rect = anchorRef.current?.getBoundingClientRect()
    if (rect === undefined) {
      return
    }
    const width = 256
    const edge = 8
    const left = Math.max(edge, Math.min(rect.left, window.innerWidth - edge - width))
    const roomBelow = window.innerHeight - rect.bottom
    const roomAbove = rect.top
    const opensAbove = roomBelow < 96 && roomAbove > roomBelow
    setBox({
      left,
      top: opensAbove ? null : rect.bottom,
      bottom: opensAbove ? window.innerHeight - rect.top : null
    })
  }

  return (
    <span
      ref={anchorRef}
      onMouseEnter={() => {
        hovered.current = true
        place()
      }}
      onMouseLeave={() => {
        hovered.current = false
        if (!focused.current) setBox(null)
      }}
    >
      <Badge
        as="button"
        type="button"
        {...riskBadge[risk.tone]}
        className="shrink-0 cursor-pointer whitespace-nowrap"
        aria-describedby={box === null ? undefined : tooltipId}
        onFocus={() => {
          focused.current = true
          place()
        }}
        onBlur={() => {
          focused.current = false
          if (!hovered.current) setBox(null)
        }}
        onPointerDown={() => {
          // Pulsar puede enfocar el botón y abrir la ayuda antes del clic.
          openOnPointerDown.current = isOpen
        }}
        onClick={(event) => {
          event.stopPropagation()
          if (event.detail > 0 && openOnPointerDown.current) setBox(null)
          else if (!isOpen) place()
        }}
      >
        {risk.label}
      </Badge>
      {box !== null
        ? createPortal(
            <span
              id={tooltipId}
              role="tooltip"
              className={`teacher-panel fixed z-50 w-64 ${box.top === null ? 'pb-1.5' : 'pt-1.5'}`}
              style={{
                top: box.top ?? undefined,
                bottom: box.bottom ?? undefined,
                left: box.left
              }}
              onClick={(event) => event.stopPropagation()}
            >
              <span className="tip popover-in flex w-64 flex-col gap-1 px-3.5 py-3 text-sm leading-snug">
                <span className="font-medium">{risk.header}</span>
                <span className="tip-body">{risk.explanation}</span>
              </span>
            </span>,
            document.body
          )
        : null}
    </span>
  )
}
