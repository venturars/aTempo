import type { Meta, StoryObj } from '@storybook/react-vite'
import { ListPages, type PaginationLabels, type PaginationState } from 'atempo-ui'
import { Frame } from '../gallery'

// Los textos llegan siempre de la app. Estos son los de una lista de cursos en español.
const labels: PaginationLabels = {
  navigation: 'Páginas de cursos',
  previous: 'Página anterior',
  next: 'Página siguiente',
  page: (page) => `Página ${page}`
}

// Lo que devuelve usePagination con 45 cursos de 20 en 20, en la segunda página.
const pages: PaginationState<unknown> = {
  page: 2,
  pageCount: 3,
  items: [],
  from: 21,
  to: 40,
  total: 45,
  setPage: () => undefined
}

const meta = {
  title: 'Navegación/ListPages',
  component: ListPages,
  args: { labels },
  decorators: [
    (Story) => (
      <Frame>
        <Story />
      </Frame>
    )
  ]
} satisfies Meta<typeof ListPages>

export default meta

type Story = StoryObj<typeof meta>

export const UnderAList: Story = {
  name: 'Debajo de una lista',
  args: { pages, range: '21–40 de 45 cursos' }
}
