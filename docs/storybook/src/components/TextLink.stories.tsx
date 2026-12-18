import type { Meta, StoryObj } from '@storybook/react-vite'
import { TextLink } from 'atempo-ui'
import { framed } from '../gallery'

const meta = {
  title: 'Navegación/TextLink',
  component: TextLink,
  parameters: {
    docs: {
      description: {
        component:
          'Enlace dentro de un texto. Con `as` pinta otro elemento, como `button`, y acepta sus atributos. Para el `Link` del router no se usa `TextLink`: `<Link to="/admin/courses" className={textLinkClassName({ hover: true })}>` conserva la comprobación de las rutas.'
      }
    }
  },
  decorators: [framed]
} satisfies Meta<typeof TextLink>

export default meta

type Story = StoryObj<typeof meta>

export const InText: Story = {
  name: 'En un texto',
  args: { href: '#cursos', children: 'Cursos' }
}

export const OnHover: Story = {
  name: 'Subrayado al pasar',
  args: { href: '#cursos', hover: true, children: 'Inteligencia artificial' }
}

export const ButtonLike: Story = {
  name: 'Botón con aspecto de enlace',
  args: { as: 'button', type: 'button', tone: 'primary', className: 'font-medium', children: 'Crear cuenta' }
}
