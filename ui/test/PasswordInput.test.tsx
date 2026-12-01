import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PasswordInput, type PasswordInputLabels } from '../src'

afterEach(cleanup)

const labels: PasswordInputLabels = { show: 'Mostrar contraseña', hide: 'Ocultar contraseña' }

describe('PasswordInput', () => {
  it('hides the password until the eye button shows it', () => {
    render(<PasswordInput aria-label="Contraseña" defaultValue="clase-2026" labels={labels} />)
    const field = screen.getByLabelText('Contraseña') as HTMLInputElement
    expect(field.type).toBe('password')

    fireEvent.click(screen.getByRole('button', { name: 'Mostrar contraseña' }))
    expect(field.type).toBe('text')

    fireEvent.click(screen.getByRole('button', { name: 'Ocultar contraseña' }))
    expect(field.type).toBe('password')
  })

  it('hides it again when the form is sent', () => {
    render(
      <form onSubmit={(event) => event.preventDefault()}>
        <PasswordInput aria-label="Contraseña" defaultValue="clase-2026" labels={labels} />
        <button type="submit">Entrar</button>
      </form>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar contraseña' }))
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    expect((screen.getByLabelText('Contraseña') as HTMLInputElement).type).toBe('password')
  })

  it('uses the labels of the app and puts the field classes on the wrapper', () => {
    render(
      <PasswordInput
        aria-label="Password"
        className="input input-error w-full"
        labels={{ show: 'Show password', hide: 'Hide password' }}
        disabled
      />
    )
    const button = screen.getByRole('button', { name: 'Show password' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(screen.getByLabelText('Password').parentElement?.className).toBe(
      'input input-error w-full pr-1'
    )
  })
})
