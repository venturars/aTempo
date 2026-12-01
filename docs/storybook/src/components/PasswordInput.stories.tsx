import type { Meta, StoryObj } from '@storybook/react-vite'
import { PasswordInput } from 'atempo-ui'
import { Frame } from '../gallery'

const meta = {
  title: 'Entrada/PasswordInput',
  component: PasswordInput,
  // Los textos llegan siempre de la app. Estos son los del login en español.
  args: { labels: { show: 'Mostrar contraseña', hide: 'Ocultar contraseña' } },
  decorators: [
    (Story) => (
      <Frame>
        <Story />
      </Frame>
    )
  ]
} satisfies Meta<typeof PasswordInput>

export default meta

type Story = StoryObj<typeof meta>

export const WithValue: Story = {
  name: 'Con valor',
  args: { 'aria-label': 'Contraseña', defaultValue: 'clase-2026' }
}

export const WithError: Story = {
  name: 'Con error',
  args: {
    'aria-label': 'Contraseña',
    'aria-invalid': true,
    className: 'input input-error w-full',
    defaultValue: 'clase'
  }
}
