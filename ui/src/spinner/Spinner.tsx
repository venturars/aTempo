import type { ComponentPropsWithRef } from 'react'
import { classNames } from '../classNames'

export type SpinnerSize = 'md' | 'lg'

export type SpinnerProps = Omit<ComponentPropsWithRef<'span'>, 'children'> & {
  size?: SpinnerSize
  // Lo que se está cargando, para el lector de pantalla. Sin él, el spinner es decorativo.
  label?: string
}

const sizeClass: Record<SpinnerSize, string> = {
  md: '',
  lg: 'loading-lg'
}

export function Spinner({
  size = 'md',
  label,
  className,
  ...props
}: SpinnerProps): React.JSX.Element {
  const classes = classNames('loading loading-spinner', sizeClass[size], className)
  if (label === undefined) return <span {...props} className={classes} aria-hidden="true" />
  return (
    <span {...props} className={classes} role="img" aria-label={label}>
      <span className="sr-only">{label}</span>
    </span>
  )
}
