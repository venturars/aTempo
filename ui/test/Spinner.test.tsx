import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Spinner } from '../src'

afterEach(cleanup)

describe('Spinner', () => {
  it('exposes its label on the spinner inside a status', () => {
    render(
      <main role="status">
        <Spinner size="lg" label="Abriendo administración" />
      </main>
    )
    expect(screen.getByRole('status').textContent).toBe('Abriendo administración')
    const spinner = screen.getByRole('img', { name: 'Abriendo administración' })
    expect(spinner.className).toBe('loading loading-spinner loading-lg')
    expect(spinner.getAttribute('aria-label')).toBe('Abriendo administración')
    expect(spinner.getAttribute('aria-hidden')).toBeNull()
    expect(screen.getAllByRole('img', { name: 'Abriendo administración' })).toHaveLength(1)
  })

  it('is hidden from screen readers without a label', () => {
    const { container } = render(<Spinner className="motion-reduce:animate-none" />)
    const spinner = container.firstElementChild!
    expect(spinner.getAttribute('aria-hidden')).toBe('true')
    expect(screen.queryByRole('img')).toBeNull()
    expect(spinner.className).toBe('loading loading-spinner motion-reduce:animate-none')
  })
})
