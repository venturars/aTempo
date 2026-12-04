import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TextLink, textLinkClassName } from '../src'

afterEach(cleanup)

describe('TextLink', () => {
  it('turns its props into daisyUI classes', () => {
    render(
      <TextLink href="/cursos" hover>
        Cursos
      </TextLink>
    )
    expect(screen.getByRole('link', { name: 'Cursos' }).className).toBe('link link-hover')
  })

  it('gives its classes for the router Link', () => {
    expect(textLinkClassName({ hover: true })).toBe('link link-hover')
    expect(textLinkClassName({ tone: 'primary' })).toBe('link link-primary')
    expect(textLinkClassName({}, 'w-fit')).toBe('link w-fit')
  })

  it('can be another element', () => {
    render(
      <TextLink as="button" type="button" tone="primary" className="font-medium">
        Crear cuenta
      </TextLink>
    )
    expect(screen.getByRole('button', { name: 'Crear cuenta' }).className).toBe(
      'link link-primary font-medium'
    )
  })
})
