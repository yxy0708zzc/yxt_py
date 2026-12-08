import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushBeforeLogout, LocalAuthError, localAuthRequest } from '../api/localAuth'
import { useAuthStore } from './auth'

vi.mock('../api/localAuth', async (original) => ({
  ...(await original<typeof import('../api/localAuth')>()),
  localAuthRequest: vi.fn(),
  flushBeforeLogout: vi.fn().mockResolvedValue(undefined),
}))
const account = {
  id: 'session-test-user',
  username: '会话测试',
  role: 'user',
  qualification: 'unverified',
}
const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}
describe('session navigation regression', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(localAuthRequest).mockReset()
    vi.mocked(flushBeforeLogout).mockResolvedValue(undefined)
  })
  async function loggedIn() {
    const auth = useAuthStore()
    vi.mocked(localAuthRequest).mockResolvedValue({ user: account })
    await auth.login('fixture', 'fixture-password')
    vi.mocked(localAuthRequest).mockClear()
    return auth
  }
  it.each([new TypeError('Failed to fetch'), new LocalAuthError('busy', 503)])(
    'temporary failure does not require login again: %s',
    async (error) => {
      const auth = await loggedIn()
      vi.mocked(localAuthRequest).mockRejectedValue(error)
      await auth.verifySession()
      expect(auth.isLoggedIn).toBe(true)
      expect(auth.user?.id).toBe(account.id)
    },
  )
  it.each([401, 403])('server rejection %s still expires authentication', async (status) => {
    const auth = await loggedIn()
    vi.mocked(localAuthRequest).mockRejectedValue(new LocalAuthError('expired', status))
    await auth.verifySession()
    expect(auth.isLoggedIn).toBe(false)
  })
  it('authoritative null session logs out', async () => {
    const auth = await loggedIn()
    vi.mocked(localAuthRequest).mockResolvedValue({ user: null })
    await auth.verifySession()
    expect(auth.user).toBeNull()
  })
  it('rapid navigations share a pending session check', async () => {
    const auth = await loggedIn(),
      request = deferred<{ user: typeof account }>()
    vi.mocked(localAuthRequest).mockReturnValue(request.promise)
    const checks = [auth.verifySession(), auth.verifySession(), auth.verifySession()]
    expect(localAuthRequest).toHaveBeenCalledTimes(1)
    request.resolve({ user: account })
    await Promise.all(checks)
  })
  it('late old session response cannot replace a newly logged in account', async () => {
    const auth = await loggedIn(),
      request = deferred<{ user: null }>()
    vi.mocked(localAuthRequest).mockReturnValueOnce(request.promise)
    const old = auth.verifySession()
    vi.mocked(localAuthRequest).mockResolvedValueOnce({
      user: { ...account, id: 'second-account' },
    })
    await auth.login('second', 'fixture-password')
    request.resolve({ user: null })
    await old
    expect(auth.user?.id).toBe('second-account')
  })
  it('late verification cannot restore a logged out session', async () => {
    const auth = await loggedIn(),
      request = deferred<{ user: typeof account }>()
    vi.mocked(localAuthRequest)
      .mockReturnValueOnce(request.promise)
      .mockResolvedValueOnce({ ok: true })
    const old = auth.verifySession()
    await auth.logout()
    request.resolve({ user: account })
    await old
    expect(auth.user).toBeNull()
  })
  it('a transient initialization failure is retried instead of leaving the user anonymous', async () => {
    const auth = useAuthStore()
    vi.mocked(localAuthRequest)
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce({ user: account })
    await auth.initialize()
    expect(auth.isLoggedIn).toBe(true)
  })
  it('failed initialization remains retryable rather than permanently anonymous', async () => {
    const auth = useAuthStore()
    vi.mocked(localAuthRequest)
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockRejectedValueOnce(new TypeError('offline'))
    await expect(auth.initialize()).rejects.toThrow('offline')
    expect(auth.ready).toBe(false)
    vi.mocked(localAuthRequest).mockResolvedValueOnce({ user: account })
    await auth.initialize()
    expect(auth.isLoggedIn).toBe(true)
  })
  it('an anonymous tab discovers a valid session created in another tab without repeat login', async () => {
    const auth = useAuthStore()
    vi.mocked(localAuthRequest).mockResolvedValueOnce({ user: null })
    await auth.initialize()
    vi.mocked(localAuthRequest).mockResolvedValueOnce({ user: account })
    await auth.verifySession()
    expect(auth.isLoggedIn).toBe(true)
  })
  it('verification started during logout flush cannot reauthenticate after logout finishes', async () => {
    const auth = await loggedIn()
    const flush = deferred<void>(),
      request = deferred<{ user: typeof account }>()
    vi.mocked(flushBeforeLogout).mockReturnValue(flush.promise)
    const logout = auth.logout()
    vi.mocked(localAuthRequest)
      .mockReturnValueOnce(request.promise)
      .mockResolvedValueOnce({ ok: true })
    const check = auth.verifySession()
    flush.resolve(undefined)
    await logout
    request.resolve({ user: account })
    await check
    expect(auth.isLoggedIn).toBe(false)
  })
})
