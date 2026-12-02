import type { Meta, StoryObj } from '@storybook/react-vite'
import { Alert } from 'atempo-ui'
import { framed } from '../gallery'

const meta = {
  title: 'Aviso/Alert',
  component: Alert,
  parameters: {
    docs: {
      description: {
        component:
          'El `role` lo pone quien lo usa: `alert` si el aviso interrumpe (un error), `status` si informa sin interrumpir. Con `as` pinta otro elemento, como `p`, y acepta sus atributos.'
      }
    }
  },
  decorators: [framed]
} satisfies Meta<typeof Alert>

export default meta

type Story = StoryObj<typeof meta>

export const ErrorNotice: Story = {
  name: 'Error',
  args: {
    variant: 'soft',
    tone: 'error',
    role: 'alert',
    children: 'No se pudo cerrar la sesión. Inténtalo otra vez.'
  }
}

export const Warning: Story = {
  name: 'Advertencia',
  args: {
    variant: 'soft',
    tone: 'warning',
    role: 'alert',
    children: 'Los datos de hoy todavía son provisionales.'
  }
}

export const Info: Story = {
  name: 'Información',
  args: {
    variant: 'soft',
    tone: 'info',
    role: 'status',
    children: 'Entra para registrar tu asistencia.'
  }
}

export const Plain: Story = {
  name: 'Gris',
  args: { role: 'status', children: 'Esta invitación ya no vale.' }
}
