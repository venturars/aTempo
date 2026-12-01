import type { Meta, StoryObj } from '@storybook/react-vite'
import { Pagination, type PaginationLabels } from 'atempo-ui'
import { useArgs } from 'storybook/preview-api'
import { fn } from 'storybook/test'
import { Frame } from '../gallery'

// Los textos llegan siempre de la app. Estos son los del escritorio en español.
const labels: PaginationLabels = {
  navigation: 'Páginas de sesiones',
  previous: 'Página anterior',
  next: 'Página siguiente',
  page: (page) => `Página ${page}`
}

const meta = {
  title: 'Navegación/Pagination',
  component: Pagination,
  args: { onPageChange: fn(), labels },
  // La página cambia al pulsar, como en una lista de verdad: se actualiza el arg `page`
  // (así Controls lo refleja) y se llama a `onPageChange` (así Actions lo registra).
  render: function Render(args) {
    const [, updateArgs] = useArgs()
    const changePage = (page: number) => {
      updateArgs({ page })
      args.onPageChange(page)
    }
    return <Pagination {...args} onPageChange={changePage} />
  },
  decorators: [
    (Story) => (
      <Frame>
        <Story />
      </Frame>
    )
  ]
} satisfies Meta<typeof Pagination>

export default meta

type Story = StoryObj<typeof meta>

export const FewPages: Story = {
  name: 'Pocas páginas',
  args: { page: 2, pageCount: 5 }
}

export const ManyPages: Story = {
  name: 'Muchas páginas, con huecos',
  args: { page: 10, pageCount: 20 }
}

export const SmallPages: Story = {
  name: 'Pequeña, para tablas',
  args: { page: 1, pageCount: 12, size: 'sm' }
}
