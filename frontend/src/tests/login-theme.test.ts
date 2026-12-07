import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LoginView from '@/views/LoginView.vue'
import App from '@/App.vue'
import { useTheme } from '@/composables/useTheme'
import { useUserStore } from '@/stores/user'
import { authApi } from '@/api/auth'
import { i18n } from '@/i18n'

vi.mock('@/api/auth', () => ({ authApi: { login: vi.fn(), logout: vi.fn() } }))

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  vi.mocked(authApi.login).mockResolvedValue({ user: { id: 'theme-user', email: 'theme@example.com', username: 'Theme' } } as Awaited<ReturnType<typeof authApi.login>>)
  vi.mocked(authApi.logout).mockResolvedValue({ success: true })
})
afterEach(() => vi.clearAllMocks())

describe('login theme continuity', () => {
  it('shows the incorrect-credentials alert and stays on the login page after a 401', async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce({ statusCode: 401 })
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/login', component: LoginView, meta: { guest: true } },
      { path: '/register', component: { template: '<div />' } },
    ] })
    await router.push('/login')
    const wrapper = mount(App, { global: { plugins: [router, i18n] } })
    await wrapper.get('input[type="email"]').setValue('theme@example.com')
    await wrapper.get('input[type="password"]').setValue('wrong-password')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toBe(i18n.global.t('auth.invalidCredentials'))
    expect(wrapper.get<HTMLInputElement>('input[type="email"]').element.value).toBe('theme@example.com')
    expect(wrapper.get<HTMLInputElement>('input[type="password"]').element.value).toBe('wrong-password')
    expect(router.currentRoute.value.path).toBe('/login')
    wrapper.unmount()
  })

  it.each([
    { dark: false, query: '', expected: '/dashboard' },
    { dark: true, query: '', expected: '/dashboard' },
    { dark: false, query: '?redirect=%2F', expected: '/dashboard' },
    { dark: false, query: '?redirect=%2Fsettings', expected: '/settings' },
    { dark: false, query: '?redirect=%2F%2Fexample.com', expected: '/dashboard' },
  ])('logs in directly to $expected with business blue light theme (dark=$dark, query=$query)', async ({dark, query, expected}) => {
    const theme = useTheme()
    theme.setTheme(dark)
    theme.setPalette('purple')
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/login', component: LoginView },
      { path: '/', component: { template: '<div>Workspace</div>' } },
      { path: '/dashboard', component: { template: '<div>Dashboard</div>' } },
      { path: '/settings', component: { template: '<div>Settings</div>' } },
      { path: '/register', component: { template: '<div />' } },
    ] })
    await router.push('/login' + query)
    const wrapper = mount(LoginView, { global: { plugins: [router, i18n] } })
    await wrapper.get('input[type="email"]').setValue('theme@example.com')
    await wrapper.get('input[type="password"]').setValue('test-password')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(expected)
    expect(document.documentElement.dataset.palette).toBe('blue')
    expect(localStorage.getItem('autoflow-palette')).toBe('blue')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(localStorage.getItem('autoflow-theme')).toBe('light')
    await useUserStore().logout()
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    vi.resetModules()
    const freshTheme = await import('@/composables/useTheme')
    freshTheme.initializeTheme()
    expect(freshTheme.useTheme().isDark.value).toBe(false)
    wrapper.unmount()
  })
})
