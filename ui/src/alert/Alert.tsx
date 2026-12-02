import type { ElementType } from 'react'
import { classNames } from '../classNames'
import type { PolymorphicProps } from '../polymorphic'

export type AlertVariant = 'solid' | 'soft'
export type AlertTone = 'info' | 'warning' | 'error'

type AlertOwnProps = {
  variant?: AlertVariant
  tone?: AlertTone
}

export type AlertProps<T extends ElementType = 'div'> = PolymorphicProps<T, AlertOwnProps>

const variantClass: Record<AlertVariant, string> = {
  solid: '',
  soft: 'alert-soft'
}

const toneClass: Record<AlertTone, string> = {
  info: 'alert-info',
  warning: 'alert-warning',
  error: 'alert-error'
}

// Aviso de daisyUI. El `role` (alert o status) lo pone quien lo usa: depende de si interrumpe.
export function Alert<T extends ElementType = 'div'>({
  as,
  variant = 'solid',
  tone,
  className,
  ...props
}: AlertProps<T>): React.JSX.Element {
  const Root: ElementType = as ?? 'div'
  const classes = classNames('alert', variantClass[variant], tone && toneClass[tone], className)
  return <Root {...props} className={classes} />
}
