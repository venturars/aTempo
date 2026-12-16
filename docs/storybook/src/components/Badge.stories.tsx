import type { Meta, StoryObj } from '@storybook/react-vite'
import { Badge } from 'atempo-ui'
import { framed } from '../gallery'

const meta = {
  title: 'Datos/Badge',
  component: Badge,
  parameters: {
    docs: {
      description: {
        component:
          'Sin `tone` es la etiqueta gris del tema; `tone="neutral"` es otra, más oscura. Con `as` pinta otro elemento (`p`, `button`) y acepta sus atributos. Las marcas de asistencia usan `variant="soft"` y `size="sm"`.'
      }
    }
  },
  decorators: [framed]
} satisfies Meta<typeof Badge>

export default meta

type Story = StoryObj<typeof meta>

export const Present: Story = {
  name: 'Presente',
  args: { variant: 'soft', size: 'sm', tone: 'success', children: 'Presente' }
}

export const Late: Story = {
  name: 'Tarde',
  args: { variant: 'soft', size: 'sm', tone: 'warning', children: 'Tarde' }
}

export const Absent: Story = {
  name: 'Ausente',
  args: { variant: 'soft', size: 'sm', tone: 'error', children: 'Ausente' }
}

export const Pending: Story = {
  name: 'Pendiente',
  args: { variant: 'soft', size: 'sm', tone: 'neutral', children: 'Pendiente' }
}

export const Grey: Story = {
  name: 'Gris',
  args: { variant: 'soft', size: 'sm', children: 'Sin registro' }
}

export const Ghost: Story = {
  name: 'Ghost',
  args: { variant: 'ghost', children: 'Cancelada' }
}
