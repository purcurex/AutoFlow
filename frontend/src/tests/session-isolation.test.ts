import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useUserStore } from '@/stores/user'
import { useAutoFlowStore } from '@/stores/autoflow'
import { autoflowApi } from '@/api/autoflow'
import { authApi } from '@/api/auth'
import { getWorkbenchAccess } from '@/api/workbench-access'
import { refreshWorkbenchAccess, useWorkbenchAccess } from '@/composables/useWorkbenchAccess'

vi.mock('@/api/autoflow', () => ({ autoflowApi: { getWorkflows: vi.fn() } }))
vi.mock('@/api/auth', () => ({ authApi: { login: vi.fn(), logout: vi.fn(), getProfile: vi.fn() } }))
vi.mock('@/api/workbench-access', () => ({ getWorkbenchAccess: vi.fn() }))
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const userB = { id: 'user-b', username: 'B', email: 'b@example.test', role: 'user' } as any

beforeEach(() => { setActivePinia(createPinia()); localStorage.clear(); vi.clearAllMocks() })

describe('account session isolation', () => {
  it('clears business state immediately, before logout completes', async () => {
    const users = useUserStore(), flow = useAutoFlowStore()
    flow.workflows = [{ id: 'private-a' }] as any
    const logout = deferred<{ success: boolean }>()
    vi.mocked(authApi.logout).mockReturnValue(logout.promise)
    users.logout()
    expect(flow.workflows).toEqual([])
    logout.resolve({ success: true })
    await logout.promise
  })

  it('rejects old business responses after switching accounts', async () => {
    const users = useUserStore(), flow = useAutoFlowStore()
    const oldFlow = deferred<any>()
    vi.mocked(autoflowApi.getWorkflows).mockReturnValue(oldFlow.promise)
    const flowRequest = flow.fetchWorkflows()
    const flowRejected = expect(flowRequest).rejects.toThrow(/session/i)
    vi.mocked(authApi.login).mockResolvedValue({ user: userB } as any)
    await users.login('b@example.test', 'password')
    oldFlow.resolve({ items: [{ id: 'private-a' }] })
    await flowRejected
    expect(flow.workflows).toEqual([])
    expect(users.user?.id).toBe('user-b')
  })

  it('cannot repopulate workbench permissions after clearing the session', async () => {
    const request = deferred<any>()
    vi.mocked(getWorkbenchAccess).mockReturnValue(request.promise)
    const refresh = refreshWorkbenchAccess()
    const rejected = expect(refresh).rejects.toThrow(/session|superseded/i)
    useUserStore().clearSession()
    request.resolve({ roles: ['sales'], isAdmin: true })
    await rejected
    expect(useWorkbenchAccess().access.value).toBeUndefined()
  })

  it('does not let an old profile request overwrite the new account', async () => {
    const users = useUserStore(), oldProfile = deferred<any>()
    localStorage.setItem('user', JSON.stringify({ id: 'user-a' }))
    vi.mocked(authApi.getProfile).mockReturnValue(oldProfile.promise)
    const profileRequest = users.fetchUser()
    vi.mocked(authApi.login).mockResolvedValue({ user: userB } as any)
    await users.login('b@example.test', 'password')
    oldProfile.resolve({ id: 'user-a', username: 'A' })
    await profileRequest
    expect(users.user?.id).toBe('user-b')
    expect(JSON.parse(localStorage.getItem('user')!).id).toBe('user-b')
  })

  it('shares concurrent profile initialization and keeps the session on a temporary read failure', async () => {
    const users = useUserStore()
    vi.mocked(authApi.login).mockResolvedValue({ user: userB } as any)
    await users.login('b@example.test', 'password')
    let fail!: (cause: unknown) => void
    vi.mocked(authApi.getProfile).mockImplementation(() => new Promise((_resolve, reject) => { fail = reject }))
    const first = users.fetchUser(), second = users.fetchUser()
    expect(authApi.getProfile).toHaveBeenCalledTimes(1)
    fail({ statusCode: 503 })
    await Promise.all([first, second])
    expect(users.user?.id).toBe('user-b')
    expect(JSON.parse(localStorage.getItem('user')!).id).toBe('user-b')
    vi.mocked(authApi.getProfile).mockResolvedValue({ ...userB, username: 'Updated' })
    await users.fetchUser()
    expect(users.user?.username).toBe('Updated')
  })

  it('still clears a current session when profile authentication is rejected', async () => {
    const users = useUserStore()
    localStorage.setItem('user', JSON.stringify(userB)); users.user = userB
    vi.mocked(authApi.getProfile).mockRejectedValue({ statusCode: 401 })
    await users.fetchUser()
    expect(users.user).toBeNull()
    expect(localStorage.getItem('user')).toBeNull()
  })

  it('shares overlapping workbench access checks instead of rejecting the first navigation', async () => {
    const request = deferred<any>()
    vi.mocked(getWorkbenchAccess).mockReturnValue(request.promise)
    const first = refreshWorkbenchAccess(), second = refreshWorkbenchAccess()
    const both = expect(Promise.all([first, second])).resolves.toEqual([{ roles: ['sales'], isAdmin: false }, { roles: ['sales'], isAdmin: false }])
    request.resolve({ roles: ['sales'], isAdmin: false })
    await both
    expect(getWorkbenchAccess).toHaveBeenCalledTimes(1)
  })

  it('clears cached data when a different tab switches the cookie account', () => {
    const flow = useAutoFlowStore()
    flow.workflows = [{ id: 'private-a' }] as any
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'user', oldValue: JSON.stringify({ id: 'A' }), newValue: JSON.stringify({ id: 'B' }),
    }))
    expect(flow.workflows).toEqual([])
  })

  it('serializes cookie changes so a slow old login cannot replace a newer login', async () => {
    const users = useUserStore(), first = deferred<any>()
    vi.mocked(authApi.login).mockReturnValueOnce(first.promise).mockResolvedValueOnce({ user: userB } as any)
    const loginA = users.login('a@example.test', 'password')
    const rejected = expect(loginA).rejects.toThrow(/session/i)
    await Promise.resolve()
    const loginB = users.login('b@example.test', 'password')
    await Promise.resolve()
    expect(authApi.login).toHaveBeenCalledTimes(1)
    first.resolve({ user: { id: 'A' } })
    await rejected
    await loginB
    expect(authApi.login).toHaveBeenCalledTimes(2)
    expect(users.user?.id).toBe('user-b')
  })
})

it('preserves navigation display on a temporary local failure but never treats it as fresh authorization',async()=>{
 vi.mocked(getWorkbenchAccess).mockResolvedValueOnce({roles:['sales'],isAdmin:false})
 await refreshWorkbenchAccess()
 vi.mocked(getWorkbenchAccess).mockRejectedValueOnce({statusCode:503})
 await expect(refreshWorkbenchAccess()).rejects.toEqual({statusCode:503})
 expect(useWorkbenchAccess().roles.value).toEqual(['sales'])
 vi.mocked(getWorkbenchAccess).mockRejectedValueOnce({statusCode:403})
 await expect(refreshWorkbenchAccess()).rejects.toEqual({statusCode:403})
 expect(useWorkbenchAccess().roles.value).toEqual([])
})
