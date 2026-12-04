import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Badge } from '../src'

afterEach(cleanup)

describe('Badge', () => {
  it('turns its props into daisyUI classes', () => {
    render(
      <Badge variant="soft" tone="warning" size="sm">
        Tarde
      </Badge>
    )
    expect(screen.getByText('Tarde').className).toBe('badge badge-soft badge-warning badge-sm')
  })

  it('is a grey span without tone, different from neutral', () => {
    render(
      <>
        <Badge variant="soft">Sin registro</Badge>
        <Badge variant="soft" tone="neutral">
          Pendiente
        </Badge>
      </>
    )
    expect(screen.getByText('Sin registro').tagName).toBe('SPAN')
    expect(screen.getByText('Sin registro').className).toBe('badge badge-soft')
    expect(screen.getByText('Pendiente').className).toBe('badge badge-soft badge-neutral')
  })

  it('can be a button', () => {
    render(
      <Badge as="button" type="button" variant="soft" size="sm">
        Fechas
      </Badge>
    )
    expect(screen.getByRole('button', { name: 'Fechas' }).className).toBe(
      'badge badge-soft badge-sm'
    )
  })
})
