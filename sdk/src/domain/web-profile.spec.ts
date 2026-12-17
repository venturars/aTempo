import type { PersonRole } from './person-role'
import {
  findDemoWebProfile,
  findWebProfile,
  getNewAccountWebProfile,
} from './web-profile'

function person(roles: PersonRole[]) {
  return { roles }
}

describe('findWebProfile', () => {
  it('does not grant a demo profile when demo access is disabled', () => {
    expect(
      findWebProfile({
        email: 'profesor@atempo.test',
        person: null,
        allowDemo: false,
      }),
    ).toBeUndefined()
    expect(
      findWebProfile({
        email: 'profesor@atempo.test',
        person: person(['teacher']),
        allowDemo: false,
      }),
    ).toBe('teacher')
  })
  it('gives the active person role over the demo profile', () => {
    expect(
      findWebProfile({
        email: 'ada.lopez@clase.test',
        allowDemo: true,
        person: person(['organization_admin']),
      }),
    ).toBe('admin')
    expect(
      findWebProfile({
        email: 'profesor@atempo.test',
        person: null,
        allowDemo: true,
      }),
    ).toBe('admin')
  })

  it('requires an active person for persistent profiles, including demo addresses', () => {
    const email = 'ada.lopez@clase.test'
    expect(
      findWebProfile({ email, person: null, allowDemo: false }),
    ).toBeUndefined()
    expect(
      findWebProfile({ email, person: person(['student']), allowDemo: false }),
    ).toBe('student')
    expect(
      findWebProfile({ email, person: person(['teacher']), allowDemo: false }),
    ).toBe('teacher')
    expect(
      findWebProfile({
        email,
        person: person(['organization_admin']),
        allowDemo: false,
      }),
    ).toBe('admin')
  })

  it('gives admin to an organization admin', () => {
    expect(
      findWebProfile({
        email: 'admin@example.test',
        person: person(['organization_admin']),
      }),
    ).toBe('admin')
  })

  it.each(['teacher', 'student'] as const)(
    'gives %s to the corresponding person',
    (role) => {
      expect(
        findWebProfile({
          email: `${role}@example.test`,
          person: person([role]),
        }),
      ).toBe(role)
    },
  )

  it('gives no profile when the directory supplies no active person', () => {
    expect(
      findWebProfile({ email: 'nobody@example.test', person: null }),
    ).toBeUndefined()
  })

  it('finds a demo account written with uppercase or spaces', () => {
    expect(
      findWebProfile({
        email: '  Profesor@ATEMPO.test ',
        person: null,
        allowDemo: true,
      }),
    ).toBe('admin')
  })

  it('uses the active student role when demo mode is off', () => {
    const email = 'ada.lopez@clase.test'
    expect(findWebProfile({ email, person: null })).toBeUndefined()
    expect(
      findWebProfile({
        email,
        person: { roles: ['student'], invitationStatus: 'pending' },
      }),
    ).toBeUndefined()
    expect(
      findWebProfile({
        email,
        person: { roles: ['student'], invitationStatus: 'active' },
      }),
    ).toBe('student')
  })

  it('gives no error for an email with an invalid format', () => {
    expect(
      findWebProfile({ email: '  NO-ES-UN-CORREO  ', person: null }),
    ).toBeUndefined()
  })
})

describe('findDemoWebProfile', () => {
  it('gives the profile of a demo account', () => {
    expect(findDemoWebProfile('profesor@atempo.test')).toBe('admin')
    expect(findDemoWebProfile('ada.lopez@clase.test')).toBe('student')
  })

  it('gives undefined for an email that is not a demo account', () => {
    expect(findDemoWebProfile('otra@clase.test')).toBeUndefined()
  })
})

describe('getNewAccountWebProfile', () => {
  it('gives admin to a new account', () => {
    expect(getNewAccountWebProfile()).toBe('admin')
  })
})
