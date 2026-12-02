import type { Meta, StoryObj } from '@storybook/react-vite'
import { Button, ButtonGroup, ButtonGroupItem } from 'atempo-ui'
import { framed } from '../gallery'

const meta = {
  title: 'Acciones/ButtonGroup',
  component: ButtonGroup,
  parameters: {
    docs: {
      description: {
        component:
          'Botones pegados, con las esquinas redondas solo en los extremos. Cada `Button` de dentro se marca solo; otra pieza, como un campo, va en `ButtonGroupItem`.'
      }
    }
  },
  decorators: [framed]
} satisfies Meta<typeof ButtonGroup>

export default meta

type Story = StoryObj<typeof meta>

export const Choice: Story = {
  name: 'Elegir una opción',
  args: {
    role: 'group',
    'aria-label': 'Idioma',
    children: (
      <>
        <Button type="button" size="sm" aria-pressed="false">
          Español
        </Button>
        <Button type="button" size="sm" tone="primary" aria-pressed="true">
          English
        </Button>
      </>
    )
  }
}

export const Stepper: Story = {
  name: 'Contador',
  args: {
    children: (
      <>
        <Button type="button" size="sm" shape="square" aria-label="Menos">
          −
        </Button>
        <ButtonGroupItem as="label" className="input input-sm w-16">
          <input type="number" aria-label="Minutos" defaultValue={10} />
        </ButtonGroupItem>
        <Button type="button" size="sm" shape="square" aria-label="Más">
          +
        </Button>
      </>
    )
  }
}
