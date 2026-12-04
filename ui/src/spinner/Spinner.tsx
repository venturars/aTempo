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

// El nombre va como texto oculto, no como aria-label: un <span> sin rol no tiene nombre
// para el lector de pantalla, y el texto sí se lee dentro de un role="status".
export function Spinner({
  size = 'md',
  label,
  className,
  ...props
}: SpinnerProps): React.JSX.Element {
  const classes = classNames('loading loading-spinner', sizeClass[size], className)
  if (label === undefined) return <span {...props} className={classes} aria-hidden="true" />
  return (
    <span {...props} className={classes}>
      <span className="sr-only">{label}</span>
    </span>
  )
}
