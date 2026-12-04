import type { Meta, StoryObj } from '@storybook/react-vite'
import { Spinner } from 'atempo-ui'
import { framed } from '../gallery'

const meta = {
  title: 'Aviso/Spinner',
  component: Spinner,
  parameters: {
    docs: {
      description: {
        component:
          'Con `label`, el lector de pantalla dice qué se está cargando: va como texto oculto dentro del spinner, así se lee dentro de un `role="status"`. Sin él, el spinner es decorativo y queda oculto: úsalo así solo si un texto al lado ya lo dice.'
      }
    }
  },
  decorators: [framed]
} satisfies Meta<typeof Spinner>

export default meta

type Story = StoryObj<typeof meta>

export const Named: Story = {
  name: 'Con nombre',
  args: { label: 'Cargando las clases de hoy' }
}

export const Large: Story = {
  name: 'Grande, a pantalla completa',
  args: { size: 'lg', label: 'Abriendo administración' }
}

export const Decorative: Story = {
  name: 'Decorativo, junto a un texto',
  args: {}
}
