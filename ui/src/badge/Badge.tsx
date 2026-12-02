import type { ElementType } from 'react'
import { classNames } from '../classNames'
import type { PolymorphicProps } from '../polymorphic'

export type BadgeVariant = 'solid' | 'soft' | 'ghost'
export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'error'
export type BadgeSize = 'sm' | 'md'

type BadgeOwnProps = {
  variant?: BadgeVariant
  tone?: BadgeTone
  size?: BadgeSize
}

export type BadgeProps<T extends ElementType = 'span'> = PolymorphicProps<T, BadgeOwnProps>

const variantClass: Record<BadgeVariant, string> = {
  solid: '',
  soft: 'badge-soft',
  ghost: 'badge-ghost'
}

const toneClass: Record<BadgeTone, string> = {
  neutral: 'badge-neutral',
  info: 'badge-info',
  success: 'badge-success',
  warning: 'badge-warning',
  error: 'badge-error'
}

const sizeClass: Record<BadgeSize, string> = {
  sm: 'badge-sm',
  md: ''
}

// Etiqueta de daisyUI. Sin `tone` es la gris del tema; `tone="neutral"` es la oscura.
export function Badge<T extends ElementType = 'span'>({
  as,
  variant = 'solid',
  tone,
  size = 'md',
  className,
  ...props
}: BadgeProps<T>): React.JSX.Element {
  const Root: ElementType = as ?? 'span'
  const classes = classNames(
    'badge',
    variantClass[variant],
    tone && toneClass[tone],
    sizeClass[size],
    className
  )
  return <Root {...props} className={classes} />
}
