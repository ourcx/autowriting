/* ============================================================
 * useAuth.ts — 用户认证全局状态管理
 * 存储 JWT token 到 localStorage，提供 login/logout/user/isAdmin
 * ============================================================ */

import { useSyncExternalStore } from 'react'
import axios from 'axios'
import posthog from 'posthog-js'
import type { UserQuotaSnapshot } from '../../shared/platformAiConfig'

export interface AuthUser {
  id: string
  username: string
  email?: string | null
  role: 'admin' | 'user'
  disabled?: boolean
  quota?: UserQuotaSnapshot
}

interface AuthState {
  token: string | null
  user: AuthUser | null
  /** 首次初始化（从 localStorage 恢复并验证 token）是否完成 */
  initialized: boolean
}

const TOKEN_KEY = 'auth_token'
let logoutRequestInFlight = false

// ── 内部状态 ──
let state: AuthState = {
  token: null,
  user: null,
  initialized: false,
}

const listeners = new Set<() => void>()

// ── PostHog：用稳定的用户 id 识别用户，邮箱/用户名作为 person properties ──
function identifyUser(user: AuthUser) {
  if (!user?.id || !posthog.__loaded) return
  posthog.identify(user.id, {
    username: user.username,
    role: user.role,
    ...(user.email ? { email: user.email } : {}),
  })
}

function notify() {
  listeners.forEach(fn => fn())
}

function setState(patch: Partial<AuthState>) {
  state = { ...state, ...patch }
  notify()
}

// ── Axios 请求拦截器：自动注入 Authorization header ──
axios.interceptors.request.use(config => {
  const token = state.token || localStorage.getItem(TOKEN_KEY)
  if (token) {
    config.headers = config.headers ?? {}
    config.headers['Authorization'] = `Bearer ${token}`
  }
  return config
})

// ── Axios 响应拦截器：401 时自动登出 ──
axios.interceptors.response.use(
  res => res,
  err => {
    const message = err?.response?.data?.error
    const isAuthFailure = typeof message === 'string'
      && (message === '未登录，请先登录' || message.startsWith('Token '))
    if (err?.response?.status === 401 && state.token && isAuthFailure) {
      clearAuthState()
    }
    return Promise.reject(err)
  }
)

// ── 登录（拿到 token 后存 state + localStorage） ──
export async function login(username: string, password: string): Promise<void> {
  const res = await axios.post('/api/auth/login', { username, password })
  const { token, user } = res.data as { token: string; user: AuthUser }
  localStorage.setItem(TOKEN_KEY, token)
  setState({ token, user })
  identifyUser(user)
  if (posthog.__loaded) posthog.capture('user_logged_in')
}

// ── 注册（支持可选邮箱与 6 位验证码） ──
export async function register(
  username: string,
  password: string,
  email?: string,
  verificationCode?: string,
): Promise<void> {
  const payload: Record<string, string> = { username, password }
  if (email && email.trim()) payload.email = email.trim()
  if (verificationCode && verificationCode.trim()) payload.verificationCode = verificationCode.trim()
  const res = await axios.post('/api/auth/register', payload)
  const { token, user } = res.data as { token: string; user: AuthUser }
  localStorage.setItem(TOKEN_KEY, token)
  setState({ token, user })
  identifyUser(user)
  if (posthog.__loaded) {
    posthog.capture('user_registered', {
      has_email: Boolean(email && email.trim()),
      has_verification_code: Boolean(verificationCode && verificationCode.trim()),
    })
  }
}

export function updateAuthUserEmail(email: string | null) {
  if (!state.user) return
  setState({ user: { ...state.user, email } })
}

function clearAuthState() {
  localStorage.removeItem(TOKEN_KEY)
  setState({ token: null, user: null })
  if (posthog.__loaded) posthog.reset()
}

// ── 登出 ──
export function logout() {
  if (posthog.__loaded && state.user) posthog.capture('user_logged_out')
  const token = state.token || localStorage.getItem(TOKEN_KEY)
  if (token && !logoutRequestInFlight) {
    logoutRequestInFlight = true
    void axios.post('/api/auth/logout', undefined, {
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {}).finally(() => {
      logoutRequestInFlight = false
    })
  }
  clearAuthState()
}

// ── 应用启动时从 localStorage 恢复 token，并验证有效性 ──
export async function initAuth(): Promise<boolean> {
  const token = localStorage.getItem(TOKEN_KEY)
  if (!token) {
    setState({ initialized: true })
    return false
  }
  // 先预填 token，让拦截器能带上
  setState({ token, initialized: false })
  try {
    const res = await axios.get('/api/auth/me')
    // /api/auth/me 返回 { user: AuthUser }
    const user = (res.data.user ?? res.data) as AuthUser
    setState({ user, initialized: true })
    identifyUser(user)
    return true
  } catch {
    // token 无效，清除
    localStorage.removeItem(TOKEN_KEY)
    setState({ token: null, user: null, initialized: true })
    return false
  }
}

// ── useSyncExternalStore 接口 ──
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): AuthState {
  return state
}

export async function refreshAuthUser(): Promise<AuthUser | null> {
  const token = state.token || localStorage.getItem(TOKEN_KEY)
  if (!token) return null
  try {
    const res = await axios.get('/api/auth/me')
    const user = (res.data.user ?? res.data) as AuthUser
    setState({ user })
    return user
  } catch {
    return null
  }
}

// ── React Hook ──
export function useAuth() {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return {
    token: s.token,
    user: s.user,
    initialized: s.initialized,
    isLoggedIn: !!s.token && !!s.user,
    isAdmin: s.user?.role === 'admin',
  }
}
