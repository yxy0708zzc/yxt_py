import { describe, expect, it } from 'vitest'
import {
  completedStepDestination,
  listReturnDestination,
  safeDestination,
  qualificationDestination,
  rememberPageLocation,
  rememberedPageLocation,
} from './navigationFlow'
import type { AuthUser } from '../types/cases'
import { setLocalUser } from '../api/localAuth'

const user = {
  id: 'flow-test',
  username: '测试',
  role: 'user',
  qualification: 'unverified',
} as AuthUser
describe('completed navigation steps', () => {
  it.each(['/login', '/login/account', '/register', '/access-required'])(
    'logged in %s skips completed entry step and retains intended destination',
    (path) => {
      expect(completedStepDestination(path, '/cases?q=停车', user)).toBe('/cases?q=停车')
      expect(completedStepDestination(path, undefined, null)).toBeUndefined()
    },
  )
  it.each([
    'https://example.com',
    '//example.com',
    '/\\example.com',
    '/login?redirect=/login',
    '/register',
    '/login/account',
  ])('rejects unsafe/looping redirect %s', (value) => {
    expect(safeDestination(value)).toBe('/profile')
  })
  it.each(['pending', 'approved'] as const)(
    '%s qualification never asks to submit again',
    (qualification) => {
      const qualified = { ...user, qualification }
      expect(completedStepDestination('/qualification/apply', undefined, qualified)).toBe(
        '/qualification/status',
      )
      expect(completedStepDestination('/qualification/edit', undefined, qualified)).toBe(
        '/qualification/status',
      )
      expect(qualificationDestination(qualified)).toBe('/qualification/status')
    },
  )
  it('rejection remains editable and query strings cannot grant approval', () => {
    const rejected = { ...user, qualification: 'rejected' as const }
    expect(completedStepDestination('/qualification/edit', undefined, rejected)).toBeUndefined()
    expect(qualificationDestination(rejected)).toBe('/qualification/edit')
    expect(
      completedStepDestination('/qualification/status', '?state=approved', user),
    ).toBeUndefined()
  })
  it('old rejection page after approval goes to authoritative status', () => {
    expect(
      completedStepDestination('/qualification/rejected', undefined, {
        ...user,
        qualification: 'approved',
      }),
    ).toBe('/qualification/status')
  })
  it('case detail returns to its exact list or personal origin, never another detail/form', () => {
    expect(listReturnDestination('/cases?view=list&page=2&q=停车')).toBe(
      '/cases?view=list&page=2&q=停车',
    )
    expect(listReturnDestination('/profile?tab=info')).toBe('/profile?tab=info')
    expect(listReturnDestination('/cases/upload')).toBe('/cases')
    expect(listReturnDestination('/cases/other')).toBe('/cases')
  })
  it('main navigation resumes per-account filters without changing explicit bare URL/history semantics', () => {
    setLocalUser(user)
    rememberPageLocation('/cases', '/cases?q=停车&view=list')
    expect(rememberedPageLocation('/cases')).toBe('/cases?q=停车&view=list')
    setLocalUser({ ...user, id: 'another-flow-user' })
    expect(rememberedPageLocation('/cases')).toBe('/cases')
    setLocalUser(user)
    rememberPageLocation('/cases', '/cases')
    expect(rememberedPageLocation('/cases')).toBe('/cases')
    setLocalUser(null)
  })
})
