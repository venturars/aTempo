import type { ElementType } from 'react'
import { classNames } from '../classNames'
import type { AsProps } from '../polymorphic'

export type TextLinkLook = {
  tone?: 'primary'
  // Subrayado solo al pasar el ratón.
  hover?: boolean
}

export type TextLinkProps<T extends ElementType = 'a'> = TextLinkLook & AsProps<T, TextLinkLook>

// Las clases de un enlace de texto, más las de colocación que se pasen. Para el Link del router,
// que así conserva sus tipos de rutas:
// <Link to="/admin/courses" className={textLinkClassName({ hover: true }, 'w-fit')}>.
export function textLinkClassName(
  { tone, hover = false }: TextLinkLook = {},
  className?: string
): string {
  return classNames('link', hover && 'link-hover', tone === 'primary' && 'link-primary', className)
}

// Enlace dentro de un texto (link de daisyUI). Se llama TextLink para no chocar con el Link del router.
export function TextLink<T extends ElementType = 'a'>({
  as,
  tone,
  hover = false,
  className,
  ...props
}: TextLinkProps<T>): React.JSX.Element {
  const Root: ElementType = as ?? 'a'
  return <Root {...props} className={textLinkClassName({ tone, hover }, className)} />
}
