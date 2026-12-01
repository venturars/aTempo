import type { Meta, StoryObj } from '@storybook/react-vite'
import { Pagination, type PaginationLabels, type PaginationProps } from 'atempo-ui'
import { useState } from 'react'
import { Frame } from '../gallery'

// Los textos llegan siempre de la app. Estos son los del escritorio en español.
const labels: PaginationLabels = {
  navigation: 'Páginas de sesiones',
  previous: 'Página anterior',
  next: 'Página siguiente',
  page: (page) => `Página ${page}`
}

// La página cambia al pulsar, como en una lista de verdad.
function PaginationWithPage(props: PaginationProps) {
  const [page, setPage] = useState(props.page)
  return <Pagination {...props} page={page} onPageChange={setPage} />
}

const meta = {
  title: 'Navegación/Pagination',
  component: Pagination,
  args: { onPageChange: () => undefined, labels },
  render: (args) => <PaginationWithPage {...args} />,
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
