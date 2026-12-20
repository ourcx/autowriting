import React from 'react'
import ReactDOM from 'react-dom/client'
import axios from 'axios'
import posthog from 'posthog-js'
import App from './App'
import './index.css'
import './styles/mobile.css'

// ── PostHog：在应用入口初始化一次，其他模块直接 import posthog from 'posthog-js' ──
const posthogToken = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN
if (posthogToken) {
  posthog.init(posthogToken, {
    api_host: import.meta.env.VITE_PUBLIC_POSTHOG_HOST,
    // 全局未捕获异常 / 未处理的 Promise rejection 自动上报到 PostHog 错误追踪
    capture_exceptions: true,
  })
} else if (import.meta.env.DEV) {
  throw new Error(
    'VITE_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once VITE_PUBLIC_POSTHOG_PROJECT_TOKEN is configured',
  )
}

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
