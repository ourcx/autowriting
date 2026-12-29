import React from 'react'
import ReactDOM from 'react-dom/client'
import axios from 'axios'
import App from './App'
import { initAnalytics } from './utils/analytics'
import './index.css'

initAnalytics()

// 发版后旧标签页按旧 hash 懒加载路由 chunk 会触发 vite:preloadError；
// 带冷却时间自动刷新一次拉取最新入口，避免白屏或死点击。
const PRELOAD_RELOAD_KEY = 'dashy:vite-preload-reload-at'
const PRELOAD_RELOAD_COOLDOWN_MS = 15_000

window.addEventListener('vite:preloadError', (event) => {
  try {
    const now = Date.now()
    const lastReloadAt = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || '0')
    if (Number.isFinite(lastReloadAt) && now - lastReloadAt < PRELOAD_RELOAD_COOLDOWN_MS) {
      return
    }
    sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(now))
  } catch {
    // sessionStorage 不可用时仍尝试刷新一次，避免停留在失效 chunk
  }
  event.preventDefault()
  window.location.reload()
})

// ── Electron 生产模式：file:// 协议下 /api/* 需要重定向到本地 Express ─────────
// axios：直接设置 baseURL
// fetch：monkey-patch，让 /api 开头的相对路径自动补全
if (window.location.protocol === 'file:') {
  const API_BASE = 'http://localhost:3000'

  // axios 全局 baseURL
  axios.defaults.baseURL = API_BASE

  // fetch monkey-patch：将 /api/... 重写为 http://localhost:3000/api/...
  const _nativeFetch = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string' && input.startsWith('/')) {
      input = API_BASE + input
    } else if (input instanceof Request && input.url.startsWith('/')) {
      input = new Request(API_BASE + input.url, input)
    }
    return _nativeFetch(input, init)
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
