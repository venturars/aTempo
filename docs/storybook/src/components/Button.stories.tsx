import type { Meta, StoryObj } from '@storybook/react-vite'
import { Button } from 'atempo-ui'
import { fn } from 'storybook/test'
import { framed } from '../gallery'

const meta = {
  title: 'Acciones/Button',
  component: Button,
  args: { type: 'button', onClick: fn() },
  parameters: {
    docs: {
      description: {
        component:
          'Sin `tone` es el botón gris. Con `as` pinta otro elemento (`span`, `a`) y acepta sus atributos. `type` no tiene valor por defecto: dentro de un formulario, un botón sin `type` envía, como un `<button>`. Para el `Link` del router no se usa `Button`: `<Link to="/admin/courses" className={buttonClassName({ tone: \'primary\' })}>` conserva la comprobación de las rutas.'
      }
    }
  },
  decorators: [framed]
} satisfies Meta<typeof Button>

export default meta

type Story = StoryObj<typeof meta>

export const Primary: Story = {
  name: 'Principal',
  args: { tone: 'primary', children: 'Guardar' }
}

export const Neutral: Story = {
  name: 'Gris',
  args: { children: 'Cancelar' }
}

export const Danger: Story = {
  name: 'Peligro',
  args: { tone: 'error', children: 'Borrar' }
}

export const Ghost: Story = {
  name: 'Ghost, pequeño',
  args: { variant: 'ghost', size: 'sm', children: 'Volver' }
}

export const SoftMark: Story = {
  name: 'Suave, para una marca',
  args: { variant: 'soft', tone: 'success', size: 'xs', children: 'Presente' }
}

export const Large: Story = {
  name: 'Grande',
  args: { tone: 'primary', size: 'lg', children: 'Registrar asistencia' }
}

export const IconOnly: Story = {
  name: 'Solo icono',
  args: { variant: 'ghost', size: 'xs', shape: 'square', 'aria-label': 'Cerrar', children: '×' }
}

export const Disabled: Story = {
  name: 'Desactivado',
  args: { disabled: true, children: 'Desactivado' }
}
