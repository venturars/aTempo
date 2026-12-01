import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ListPages, type PaginationLabels, type PaginationState } from '../src'

afterEach(cleanup)

const labels: PaginationLabels = {
  navigation: 'Páginas de cursos',
  previous: 'Página anterior',
  next: 'Página siguiente',
  page: (page) => `Página ${page}`
}

function pagesOf(page: number, pageCount: number): PaginationState<unknown> {
  return {
    page,
    pageCount,
    items: [],
    from: (page - 1) * 20 + 1,
    to: Math.min(page * 20, 45),
    total: 45,
    setPage: vi.fn()
  }
}

describe('ListPages', () => {
  it('shows the range and the page buttons', () => {
    render(<ListPages pages={pagesOf(1, 3)} range="1–20 de 45 cursos" labels={labels} />)
    expect(screen.getByText('1–20 de 45 cursos')).toBeTruthy()
    const nav = screen.getByRole('navigation', { name: 'Páginas de cursos' })
    expect(nav.textContent).toBe('«123»')
  })

  it('asks for the chosen page', () => {
    const pages = pagesOf(1, 3)
    render(<ListPages pages={pages} range="1–20 de 45" labels={labels} />)
    fireEvent.click(screen.getByRole('button', { name: 'Página 2' }))
    expect(pages.setPage).toHaveBeenCalledWith(2)
  })

  it('renders nothing with one page', () => {
    const { container } = render(
      <ListPages pages={pagesOf(1, 1)} range="1–20 de 20" labels={labels} />
    )
    expect(container.innerHTML).toBe('')
  })
})
