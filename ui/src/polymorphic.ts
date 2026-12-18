import type { ComponentPropsWithRef, ElementType } from 'react'

// `as` y los atributos del elemento que pinta un componente, menos los que el componente define:
// <Badge as="button" type="button"> acepta los atributos de <button>.
export type AsProps<T extends ElementType, OwnProps> = {
  as?: T
} & Omit<ComponentPropsWithRef<T>, keyof OwnProps | 'as'>
