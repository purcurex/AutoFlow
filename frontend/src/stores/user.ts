import { defineStore } from 'pinia'
import { ref, computed, onScopeDispose } from 'vue'
import type { User } from '@/types'
import { authApi } from '@/api/auth'
import { defaultAvatarUrl, englishDisplayName, presetAvatarSrc, PRESET_AVATARS } from '@/utils/user-display'
import { assertCurrentSession, captureSession, invalidateSession, isCurrentSession, onSessionReset } from '@/utils/session'
import { useTheme } from '@/composables/useTheme'

const API_URL = import.meta.env.VITE_API_URL || '/api'

export const useUserStore = defineStore('user', () => {
  const { palette, isDark, setPalette, setTheme } = useTheme()
  const user = ref<User | null>(null)
  let profileFlight: Promise<void> | undefined
  onScopeDispose(onSessionReset(() => { user.value = null; profileFlight = undefined }))
  let authMutation: Promise<unknown> = Promise.resolve()
  function serializeAuth<T>(operation: () => Promise<T>): Promise<T> {
    const request = authMutation.then(operation)
    authMutation = request.catch(() => undefined)
    return request
  }
  const isLoggedIn = computed(() => !!user.value)
  const username = computed(() => user.value?.username || '')
  const displayName = computed(() => englishDisplayName(user.value))
  const isAdmin = computed(() => user.value?.role === 'admin')
  const avatarUrl = computed(() => {
    if (!user.value) return null
    if (!user.value.avatarUrl) return presetAvatarSrc(defaultAvatarUrl(user.value), palette.value, isDark.value)
    if (PRESET_AVATARS.some(avatar => avatar.url === user.value?.avatarUrl)) return presetAvatarSrc(user.value.avatarUrl, palette.value, isDark.value)
    // 如果是完整URL则直接返回，否则拼接API地址
    if (user.value.avatarUrl.startsWith('http')) {
      return user.value.avatarUrl
    }
    return `${API_URL.replace('/api', '')}${user.value.avatarUrl}`
  })

  async function login(email: string, password: string) {
    clearSession()
    const session = captureSession()
    const response = await serializeAuth(() => {
      assertCurrentSession(session)
      return authApi.login({ email, password })
    })
    assertCurrentSession(session)
    setPalette('blue')
    setTheme(false)
    user.value = response.user
    localStorage.setItem('user', JSON.stringify(response.user))
    return response
  }

  async function sendVerificationCode(email: string) {
    return authApi.sendVerificationCode(email)
  }

  async function register(email: string, username: string, password: string, verificationCode: string) {
    clearSession()
    const session = captureSession()
    const response = await serializeAuth(() => {
      assertCurrentSession(session)
      return authApi.register({ email, username, password, verificationCode })
    })
    assertCurrentSession(session)
    setPalette('blue')
    setTheme(false)
    user.value = response.user
    localStorage.setItem('user', JSON.stringify(response.user))
    return response
  }

  async function fetchUser() {
    // A remount during logout must not restore the still-expiring cookie session.
    if (!localStorage.getItem('user')) return
    if (profileFlight) return profileFlight
    const session = captureSession()
    const request = (async () => {
      try {
        const response = await authApi.getProfile()
        assertCurrentSession(session)
        const previous = user.value ?? JSON.parse(localStorage.getItem('user') || '{}')
        if (previous.id && (previous.id !== response.id || (previous.dataDisplayScope ?? 'self') !== (response.dataDisplayScope ?? 'self'))) invalidateSession()
        user.value = response
        localStorage.setItem('user', JSON.stringify(response))
      } catch (cause: any) {
        // Temporary read failures do not expire the authenticated cookie session.
        // Authorization is still enforced by every data endpoint.
        const status = Number(cause?.statusCode ?? cause?.response?.status ?? cause?.status)
        if (isCurrentSession(session) && (status === 401 || status === 403)) clearSession()
      }
    })()
    profileFlight = request
    try {
      await request
    } finally {
      if (profileFlight === request) profileFlight = undefined
    }
  }

  async function updateProfile(data: { username?: string; avatarUrl?: string; dataDisplayScope?: 'department' | 'self' }) {
    const session = captureSession()
    const response = await authApi.updateProfile(data)
    assertCurrentSession(session)
    if ((user.value?.dataDisplayScope ?? 'self') !== (response.dataDisplayScope ?? 'self')) invalidateSession()
    user.value = response
    localStorage.setItem('user', JSON.stringify(response))
    return response
  }

  async function uploadAvatar(file: File) {
    const session = captureSession()
    const response = await authApi.uploadAvatar(file)
    assertCurrentSession(session)
    user.value = response
    return response
  }

  function clearSession() {
    invalidateSession()
    user.value = null
    localStorage.removeItem('token')
    localStorage.removeItem('user')
  }

  function logout() {
    clearSession()
    // Serialize Set-Cookie mutations: a slow earlier login must finish before
    // logout/new login, otherwise its cookie could replace the current account.
    return serializeAuth(() => authApi.logout()).catch(() => undefined)
  }

  return {
    user,
    isLoggedIn,
    username,
    displayName,
    isAdmin,
    avatarUrl,
    login,
    sendVerificationCode,
    register,
    fetchUser,
    updateProfile,
    uploadAvatar,
    logout,
    clearSession,
  }
})
