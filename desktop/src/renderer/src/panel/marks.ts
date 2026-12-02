import type { BadgeProps } from 'atempo-ui'
import type { TextKey } from '../lang/messages'
import { text } from '../lang/useText'
import type { Attendance } from './roster'

export type MarkName = Attendance | 'cancelada' | 'sin-registro'

const markLabelKey: Record<MarkName, TextKey> = {
  presente: 'panel.marks.present',
  retraso: 'panel.marks.late',
  ausente: 'panel.marks.absent',
  pendiente: 'panel.marks.pending',
  cancelada: 'panel.marks.cancelled',
  'sin-registro': 'panel.marks.noRecord'
}

export function markLabel(mark: MarkName): string {
  return text(markLabelKey[mark])
}

// Las props del Badge de cada marca: se pasan con `<Badge {...markBadge[mark]}>`.
export const markBadge: Record<MarkName, Pick<BadgeProps, 'variant' | 'size' | 'tone'>> = {
  presente: { variant: 'soft', size: 'sm', tone: 'success' },
  retraso: { variant: 'soft', size: 'sm', tone: 'warning' },
  ausente: { variant: 'soft', size: 'sm', tone: 'error' },
  pendiente: { variant: 'soft', size: 'sm', tone: 'neutral' },
  cancelada: { variant: 'soft', size: 'sm' },
  'sin-registro': { variant: 'soft', size: 'sm' }
}
