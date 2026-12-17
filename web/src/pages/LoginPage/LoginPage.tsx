import { useEffect, useState, type FormEvent } from "react"
import { useNavigate, Link } from "react-router-dom"
import { CheckCircle2 } from "lucide-react"
import { Input } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
import { login } from "../../store/useAuth"
import {
  extractErrorMessage,
  fetchEmailAuthStatus,
  resetPasswordWithEmailCode,
  sendAuthEmailCode,
} from "../../utils/apiHelpers"
import "./LoginPage.css"

export default function LoginPage() {
  const navigate = useNavigate()
  const [mode, setMode] = useState<"login" | "forgot">("login")
  const [emailEnabled, setEmailEnabled] = useState(false)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [resetEmail, setResetEmail] = useState("")
  const [resetCode, setResetCode] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [sendingCode, setSendingCode] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [notice, setNotice] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    void fetchEmailAuthStatus()
      .then(st => setEmailEnabled(st.enabled))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (cooldown <= 0) return
    const t = window.setInterval(() => {
      setCooldown(prev => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(t)
  }, [cooldown])

  async function handleSendResetCode() {
    if (!resetEmail.trim()) {
      setError("请先输入账号绑定的邮箱")
      return
    }
    setSendingCode(true)
    setError("")
    setNotice("")
    try {
      const res = await sendAuthEmailCode(resetEmail.trim(), "reset_password")
      setCooldown(res.cooldownSeconds || 60)
      setNotice("重置密码验证码已发送至你的邮箱（10 分钟内有效）")
    } catch (err: unknown) {
      setError(extractErrorMessage(err, "验证码发送失败"))
    } finally {
      setSendingCode(false)
    }
  }

  async function handleResetSubmit(e: FormEvent) {
    e.preventDefault()
    if (!resetEmail.trim() || !resetCode.trim() || !newPassword) return
    setLoading(true)
    setError("")
    try {
      const res = await resetPasswordWithEmailCode(resetEmail.trim(), resetCode.trim(), newPassword)
      setUsername(res.username)
      setPassword("")
      setResetCode("")
      setNewPassword("")
      setMode("login")
      setNotice(`账号 ${res.username} 密码已重置，请使用新密码登录`)
    } catch (err: unknown) {
      setError(extractErrorMessage(err, "重置密码失败，请检查验证码"))
    } finally {
      setLoading(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!username.trim() || !password) return
    setLoading(true)
    setError("")
    try {
      await login(username.trim(), password)
      navigate("/", { replace: true })
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error
        || (err instanceof Error ? err.message : "登录失败，请重试")
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-root">
      <header className="auth-header">
        <Link className="auth-brand" to="/" aria-label="Dashy 首页">
          <span className="auth-brand-logo" aria-hidden="true">D</span>
          Dashy
        </Link>
      </header>

      <main className="auth-stage">
        <section className="auth-story" aria-label="产品简介">
          <span className="auth-story-kicker">创作工作台</span>
          <h2>从写稿到公众号草稿，留在同一张桌面</h2>
          <p>继续整理素材、对比候选稿、实时预览排版，再确认同步到微信草稿箱。</p>

          <div className="auth-story-media">
            <img src="/assets/ui/hero-studio.webp" alt="Dashy 创作桌面实景" />
          </div>

          <ul className="auth-story-points">
            <li><CheckCircle2 size={15} />素材出处与改稿轨迹全程保留</li>
            <li><CheckCircle2 size={15} />手机排版所见即所得，一键写入草稿箱</li>
          </ul>
        </section>

        <section className="auth-card" aria-labelledby="login-heading">
          <div className="auth-card-head">
            <h1 id="login-heading">{mode === "login" ? "登录 Dashy" : "通过邮箱重置密码"}</h1>
            <p className="auth-intro">
              {mode === "login"
                ? "输入你的用户名或已绑定邮箱，回到上次编辑的稿件。"
                : "向账号绑定的 QQ/个人邮箱发送 6 位验证码，验证后设置新密码。"}
            </p>
          </div>

          {mode === "login" ? (
            <form className="auth-form" onSubmit={handleSubmit}>
              {error && <div className="auth-error" role="alert">{error}</div>}
              {notice && <div className="auth-notice" style={{ padding: "10px 12px", borderRadius: 8, background: "#ecfdf5", color: "#065f46", fontSize: 13 }}>{notice}</div>}

              <div className="auth-field">
                <label htmlFor="username">用户名 / 邮箱</label>
                <Input
                  id="username"
                  type="text"
                  autoComplete="username"
                  placeholder="输入用户名或已绑定邮箱"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  required
                />
              </div>

              <div className="auth-field">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <label htmlFor="password">密码</label>
                  {emailEnabled && (
                    <Button
                      variant="plain"
                      type="button"
                      onClick={() => { setMode("forgot"); setError(""); setNotice("") }}
                      style={{ fontSize: 12.5, color: "var(--brand-700, #047857)", padding: 0, height: "auto" }}
                    >
                      忘记密码？
                    </Button>
                  )}
                </div>
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="输入登录密码"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                />
              </div>

              <Button variant="brand" className="auth-submit" type="submit" disabled={loading}>
                {loading ? "登录中..." : "登录"}
              </Button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={handleResetSubmit}>
              {error && <div className="auth-error" role="alert">{error}</div>}
              {notice && <div className="auth-notice" style={{ padding: "10px 12px", borderRadius: 8, background: "#ecfdf5", color: "#065f46", fontSize: 13 }}>{notice}</div>}

              <div className="auth-field">
                <label htmlFor="resetEmail">绑定邮箱</label>
                <Input
                  id="resetEmail"
                  type="email"
                  autoComplete="email"
                  placeholder="输入注册或绑定的邮箱"
                  value={resetEmail}
                  onChange={e => setResetEmail(e.target.value)}
                  required
                />
              </div>

              <div className="auth-field">
                <label htmlFor="resetCode">邮箱验证码</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <Input
                    id="resetCode"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="6 位数字验证码"
                    value={resetCode}
                    onChange={e => setResetCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    required
                  />
                  <Button
                    variant="secondary"
                    type="button"
                    disabled={sendingCode || cooldown > 0 || !resetEmail.trim()}
                    onClick={() => void handleSendResetCode()}
                    style={{ whiteSpace: "nowrap", flexShrink: 0 }}
                  >
                    {sendingCode ? "发送中…" : cooldown > 0 ? `${cooldown}s` : "获取验证码"}
                  </Button>
                </div>
              </div>

              <div className="auth-field">
                <label htmlFor="newPassword">新密码</label>
                <Input
                  id="newPassword"
                  type="password"
                  autoComplete="new-password"
                  placeholder="至少 6 个字符"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  required
                />
              </div>

              <Button variant="brand" className="auth-submit" type="submit" disabled={loading}>
                {loading ? "重置中..." : "确认重置密码"}
              </Button>
              <Button
                variant="secondary"
                type="button"
                onClick={() => { setMode("login"); setError(""); setNotice("") }}
              >
                返回登录
              </Button>
            </form>
          )}

          <p className="auth-footer">
            还没有账号？<Link to="/register">去注册</Link>
          </p>
        </section>
      </main>
    </div>
  )
}
