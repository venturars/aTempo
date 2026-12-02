import { createContext, type ComponentPropsWithRef, type ElementType } from 'react'
import { classNames } from '../classNames'
import type { AsProps } from '../polymorphic'

// Un Button dentro de un ButtonGroup se marca solo con join-item.
export const ButtonGroupContext = createContext(false)

export type ButtonGroupProps = ComponentPropsWithRef<'div'>

// Botones pegados, con las esquinas redondas solo en los extremos (join de daisyUI).
export function ButtonGroup({ className, ...props }: ButtonGroupProps): React.JSX.Element {
  return (
    <ButtonGroupContext.Provider value={true}>
      <div {...props} className={classNames('join', className)} />
    </ButtonGroupContext.Provider>
  )
}

export type ButtonGroupItemProps<T extends ElementType = 'div'> = AsProps<T, object>

// Una pieza del grupo que no es un Button, como el campo del contador de minutos.
// Lo que lleva dentro ya no es parte del grupo: un Button de dentro no se marca.
export function ButtonGroupItem<T extends ElementType = 'div'>({
  as,
  className,
  ...props
}: ButtonGroupItemProps<T>): React.JSX.Element {
  const Root: ElementType = as ?? 'div'
  return (
    <ButtonGroupContext.Provider value={false}>
      <Root {...props} className={classNames('join-item', className)} />
    </ButtonGroupContext.Provider>
  )
}
