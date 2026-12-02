import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Spinner } from '../src'

afterEach(cleanup)

describe('Spinner', () => {
  it('says its label to screen readers as hidden text', () => {
    render(
      <main role="status">
        <Spinner size="lg" label="Abriendo administración" />
      </main>
    )
    expect(screen.getByRole('status').textContent).toBe('Abriendo administración')
    const spinner = screen.getByText('Abriendo administración').parentElement!
    expect(spinner.className).toBe('loading loading-spinner loading-lg')
    expect(spinner.getAttribute('aria-hidden')).toBeNull()
  })

  it('is hidden from screen readers without a label', () => {
    const { container } = render(<Spinner className="motion-reduce:animate-none" />)
    const spinner = container.firstElementChild!
    expect(spinner.getAttribute('aria-hidden')).toBe('true')
    expect(spinner.className).toBe('loading loading-spinner motion-reduce:animate-none')
  })
})
