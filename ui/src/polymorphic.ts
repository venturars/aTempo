import type { ComponentPropsWithRef, ElementType } from 'react'

// Props de un componente que puede pintar otro elemento con `as`:
// <Button as={Link} to="/admin"> acepta las props de Link además de las suyas.
export type PolymorphicProps<T extends ElementType, OwnProps> = OwnProps & {
  as?: T
} & Omit<ComponentPropsWithRef<T>, keyof OwnProps | 'as'>
