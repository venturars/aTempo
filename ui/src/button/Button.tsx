import { useContext, type ElementType } from 'react'
import { classNames } from '../classNames'
import type { AsProps } from '../polymorphic'
import { ButtonGroupContext } from './ButtonGroup'

export type ButtonVariant = 'solid' | 'soft' | 'ghost'
export type ButtonTone = 'primary' | 'success' | 'warning' | 'error'
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg'
export type ButtonShape = 'square' | 'circle'

export type ButtonLook = {
  variant?: ButtonVariant
  tone?: ButtonTone
  size?: ButtonSize
  shape?: ButtonShape
  // El botón pulsado de un grupo, como el ámbito elegido. Pinta `btn-active`.
  active?: boolean
}

export type ButtonProps<T extends ElementType = 'button'> = ButtonLook & AsProps<T, ButtonLook>

const variantClass: Record<ButtonVariant, string> = {
  solid: '',
  soft: 'btn-soft',
  ghost: 'btn-ghost'
}

const toneClass: Record<ButtonTone, string> = {
  primary: 'btn-primary',
  success: 'btn-success',
  warning: 'btn-warning',
  error: 'btn-error'
}

const sizeClass: Record<ButtonSize, string> = {
  xs: 'btn-xs',
  sm: 'btn-sm',
  md: '',
  lg: 'btn-lg'
}

const shapeClass: Record<ButtonShape, string> = {
  square: 'btn-square',
  circle: 'btn-circle'
}

// Las clases de un botón, más las de colocación que se pasen. Para el Link del router,
// que así conserva sus tipos de rutas:
// <Link to="/admin/courses" className={buttonClassName({ tone: 'primary' }, 'w-fit')}>.
export function buttonClassName(
  { variant = 'solid', tone, size = 'md', shape, active }: ButtonLook = {},
  className?: string
): string {
  return classNames(
    'btn',
    variantClass[variant],
    tone && toneClass[tone],
    sizeClass[size],
    shape && shapeClass[shape],
    active && 'btn-active',
    className
  )
}

// Botón de daisyUI. Sin `tone` es el gris neutro. `as` pinta otro elemento (un span, un a).
// `type` no tiene valor por defecto: como en un <button>, dentro de un formulario envía.
export function Button<T extends ElementType = 'button'>({
  as,
  variant = 'solid',
  tone,
  size = 'md',
  shape,
  active,
  className,
  ...props
}: ButtonProps<T>): React.JSX.Element {
  const inGroup = useContext(ButtonGroupContext)
  const Root: ElementType = as ?? 'button'
  const classes = buttonClassName(
    { variant, tone, size, shape, active },
    classNames(inGroup && 'join-item', className)
  )
  return <Root {...props} className={classes} />
}
