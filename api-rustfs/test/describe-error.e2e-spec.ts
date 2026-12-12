import { ConfigurationError, PersistenceError } from '@atempo/errors'

import { describeFailure } from '../src/shared/describe-error'

describe('describeFailure', () => {
  it('returns the id and the cause name of an AtempoError', () => {
    const error = new PersistenceError('mensaje libre', {
      id: 'rustfs.unmapped',
      cause: new Error('otro mensaje'),
    })

    expect(describeFailure(error)).toBe('rustfs.unmapped, causa: Error')
  })

  it('adds the code of the cause when it has one', () => {
    const cause = Object.assign(new Error('socket cerrado'), {
      code: 'ECONNREFUSED',
    })
    const error = new PersistenceError('mensaje libre', {
      id: 'rustfs.unmapped',
      cause,
    })

    expect(describeFailure(error)).toBe(
      'rustfs.unmapped, causa: Error ECONNREFUSED',
    )
  })

  it('uses the S3 Code field when the cause has no code', () => {
    const cause = Object.assign(new Error('firma incorrecta'), {
      Code: 'SignatureDoesNotMatch',
    })
    const error = new PersistenceError('mensaje libre', {
      id: 'rustfs.unmapped',
      cause,
    })

    expect(describeFailure(error)).toBe(
      'rustfs.unmapped, causa: Error SignatureDoesNotMatch',
    )
  })

  it('returns the id and desconocida when an AtempoError has no cause', () => {
    const error = new ConfigurationError('Falta la variable', {
      id: 'rustfs.RUSTFS_PORT.invalid_env',
      field: 'RUSTFS_PORT',
    })

    expect(describeFailure(error)).toBe(
      'rustfs.RUSTFS_PORT.invalid_env, causa: desconocida',
    )
  })

  it('returns the name of a plain Error without its message', () => {
    expect(describeFailure(new RangeError('endpoint http://x'))).toBe(
      'RangeError',
    )
  })

  it('returns the name and code of a plain Error with code', () => {
    const error = Object.assign(new Error('mensaje con secreto'), {
      code: 'ENOTFOUND',
    })

    expect(describeFailure(error)).toBe('Error ENOTFOUND')
  })

  it('keeps a recognized S3 error name', () => {
    const error = Object.assign(new Error(), { name: 'NoSuchBucket' })

    expect(describeFailure(error)).toBe('NoSuchBucket')
  })

  it('keeps the catalog id and valid code when the cause name is unknown', () => {
    const cause = Object.assign(new Error(), {
      name: 'UnexpectedStorageError',
      Code: 'AccessDenied',
    })
    const error = new PersistenceError('Fallo de almacenamiento', {
      id: 'rustfs.unmapped',
      cause,
    })

    expect(describeFailure(error)).toBe(
      'rustfs.unmapped, causa: Error AccessDenied',
    )
  })

  it('uses Error when the name is an object', () => {
    const error = Object.assign(new Error(), { name: { value: 'TypeError' } })

    expect(describeFailure(error)).toBe('Error')
  })

  it.each([
    { label: 'an unknown Node code', fields: { code: 'EOTHER' } },
    {
      label: 'an unknown Node code even when S3 Code is recognized',
      fields: { code: 'EOTHER', Code: 'AccessDenied' },
    },
    { label: 'an unknown S3 Code', fields: { Code: 'OtherBucketStatus' } },
    { label: 'a Node code object', fields: { code: { value: 'ENOTFOUND' } } },
    { label: 'an S3 Code object', fields: { Code: { value: 'AccessDenied' } } },
  ])('omits $label and keeps the error type', ({ fields }) => {
    const error = Object.assign(new TypeError(), fields)

    expect(describeFailure(error)).toBe('TypeError')
  })

  it('returns desconocida for a value that is not an Error', () => {
    expect(describeFailure('texto suelto')).toBe('desconocida')
    expect(describeFailure(undefined)).toBe('desconocida')
    expect(describeFailure({ name: 'Error', code: 'ETIMEDOUT' })).toBe(
      'desconocida',
    )
  })
})
