import { cleanup, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { Button, buttonClassName, ButtonGroup, ButtonGroupItem } from '../src'

afterEach(cleanup)

describe('Button', () => {
  it('turns its props into daisyUI classes', () => {
    render(
      <Button variant="soft" tone="warning" size="xs" shape="square" className="w-full">
        Guardar
      </Button>
    )
    expect(screen.getByRole('button', { name: 'Guardar' }).className).toBe(
      'btn btn-soft btn-warning btn-xs btn-square w-full'
    )
  })

  it('marks the pressed button of a group with btn-active', () => {
    render(
      <Button size="sm" active>
        Clase
      </Button>
    )
    expect(screen.getByRole('button', { name: 'Clase' }).className).toBe('btn btn-sm btn-active')
  })

  it('is the plain grey button without props', () => {
    render(<Button>Cancelar</Button>)
    expect(screen.getByRole('button', { name: 'Cancelar' }).className).toBe('btn')
  })

  it('keeps the native type, so inside a form it still sends it', () => {
    render(
      <form>
        <Button>Enviar</Button>
        <Button type="button">Cerrar</Button>
      </form>
    )
    expect(screen.getByRole('button', { name: 'Enviar' }).getAttribute('type')).toBeNull()
    expect(screen.getByRole('button', { name: 'Cerrar' }).getAttribute('type')).toBe('button')
  })

  it('renders another element with as and passes its props and ref', () => {
    const ref = createRef<HTMLAnchorElement>()
    render(
      <Button as="a" href="/admin" tone="primary" ref={ref}>
        Administración
      </Button>
    )
    const link = screen.getByRole('link', { name: 'Administración' })
    expect(link.getAttribute('href')).toBe('/admin')
    expect(link.className).toBe('btn btn-primary')
    expect(ref.current).toBe(link)
  })
})

describe('buttonClassName', () => {
  it('gives the classes of Button for the router Link', () => {
    expect(buttonClassName({ tone: 'primary', size: 'lg' })).toBe('btn btn-primary btn-lg')
    expect(buttonClassName()).toBe('btn')
    expect(buttonClassName({ tone: 'primary' }, 'w-fit')).toBe('btn btn-primary w-fit')
  })
})

describe('ButtonGroup', () => {
  it('joins its buttons and other items', () => {
    render(
      <ButtonGroup role="group" aria-label="Minutos">
        <Button>−</Button>
        <ButtonGroupItem as="label">10</ButtonGroupItem>
        <Button>+</Button>
      </ButtonGroup>
    )
    const group = screen.getByRole('group', { name: 'Minutos' })
    expect(group.className).toBe('join')
    expect(screen.getByRole('button', { name: '−' }).className).toBe('btn join-item')
    expect(screen.getByText('10').tagName).toBe('LABEL')
    expect(screen.getByText('10').className).toBe('join-item')
  })

  it('leaves a button inside a group item alone', () => {
    render(
      <ButtonGroup>
        <ButtonGroupItem>
          <Button>Borrar</Button>
        </ButtonGroupItem>
      </ButtonGroup>
    )
    expect(screen.getByRole('button', { name: 'Borrar' }).className).toBe('btn')
  })

  it('leaves a button outside a group alone', () => {
    render(<Button>Suelto</Button>)
    expect(screen.getByRole('button', { name: 'Suelto' }).className).not.toContain('join-item')
  })
})
