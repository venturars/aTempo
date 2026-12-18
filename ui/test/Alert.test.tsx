import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Alert } from '../src'

afterEach(cleanup)

describe('Alert', () => {
  it('turns its props into daisyUI classes and keeps the role it is given', () => {
    render(
      <Alert as="p" variant="soft" tone="error" role="alert">
        No se pudo cerrar la sesión.
      </Alert>
    )
    const alert = screen.getByRole('alert')
    expect(alert.tagName).toBe('P')
    expect(alert.className).toBe('alert alert-soft alert-error')
  })

  it('paints the success tone', () => {
    render(
      <Alert variant="soft" tone="success" role="status">
        Aviso enviado.
      </Alert>
    )
    expect(screen.getByRole('status').className).toBe('alert alert-soft alert-success')
  })

  it('has no role of its own', () => {
    render(<Alert>Aviso</Alert>)
    expect(screen.getByText('Aviso').getAttribute('role')).toBeNull()
    expect(screen.getByText('Aviso').className).toBe('alert')
  })
})
