import type { Meta, StoryObj } from '@storybook/react-vite'
import { ListPages, type PaginationLabels, type PaginationState } from 'atempo-ui'
import { fn } from 'storybook/test'
import { framed } from '../gallery'

const labels: PaginationLabels = {
  navigation: 'Páginas de cursos',
  previous: 'Página anterior',
  next: 'Página siguiente',
  page: (page) => `Página ${page}`
}

const pages: PaginationState<unknown> = {
  page: 2,
  pageCount: 3,
  items: [],
  from: 21,
  to: 40,
  total: 45,
  setPage: fn()
}

const meta = {
  title: 'Navegación/ListPages',
  component: ListPages,
  args: { labels },
  decorators: [framed]
} satisfies Meta<typeof ListPages>

export default meta

type Story = StoryObj<typeof meta>

export const UnderAList: Story = {
  name: 'Debajo de una lista',
  args: { pages, range: '21–40 de 45 cursos' }
}
