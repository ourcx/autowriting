import { useEffect, useState, type FormEvent } from "react"
import { useNavigate, Link } from "react-router-dom"
import { CheckCircle2 } from "lucide-react"
import { Input } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
import { register } from "../../store/useAuth"
import { fetchEmailAuthStatus, sendAuthEmailCode, extractErrorMessage } from "../../utils/apiHelpers"
import "../LoginPage/LoginPage.css"

export default function RegisterPage() {
  const navigate = useNavigate()
  const [username, setUsername] = useState("")
  const [email, setEmail] = useState("")
  const [verificationCode, setVerificationCode] = useState("")
  const [emailEnabled, setEmailEnabled] = useState(false)
  const [emailRequired, setEmailRequired] = useState(false)
  const [sendingCode, setSendingCode] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [codeNotice, setCodeNotice] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    void fetchEmailAuthStatus()
      .then(st => {
        setEmailEnabled(st.enabled)
        setEmailRequired(st.requireOnRegister)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (cooldown <= 0) return
    const t = window.setInterval(() => {
      setCooldown(prev => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(t)
  }, [cooldown])

  async function handleSendCode() {
    if (!email.trim()) {
      setError("请先输入你的邮箱地址")
      return
    }
    setSendingCode(true)
    setError("")
    setCodeNotice("")
    try {
      const res = await sendAuthEmailCode(email.trim(), "register")
      setCooldown(res.cooldownSeconds || 60)
      setCodeNotice("验证码已发送至你的邮箱（10 分钟内有效），如未收到请检查垃圾箱")
    } catch (err: unknown) {
      setError(extractErrorMessage(err, "验证码发送失败，请稍后重试"))
    } finally {
      setSendingCode(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!username.trim() || !password) return
    if (emailRequired && (!email.trim() || !verificationCode.trim())) {
      setError("请填写邮箱并输入 6 位邮箱验证码")
      return
    }
    if (password !== confirm) {
      setError("两次输入的密码不一致")
      return
    }
    setLoading(true)
    setError("")
    try {
      await register(
        username.trim(),
        password,
        email.trim() || undefined,
        verificationCode.trim() || undefined,
      )
      navigate("/?welcome=1", { replace: true })
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error
        || (err instanceof Error ? err.message : "注册失败，请重试")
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
          <span className="auth-story-kicker">开启创作</span>
          <h2>开箱即用的个人深度写作工作台</h2>
          <p>注册即赠免费创作额度，无需折腾 API Key，60 秒内直接体验从选题到排版成稿。</p>

          <div className="auth-story-media">
            <img src="/assets/ui/publish-still-life.webp" alt="杂志排版与手机预览实景" />
          </div>

          <ul className="auth-story-points">
            <li><CheckCircle2 size={15} />免配置开箱即用，多视角探索“说人话”的深度文章</li>
            <li><CheckCircle2 size={15} />微信公众号、今日头条与小红书一站式排版与发布</li>
          </ul>
        </section>

        <section className="auth-card" aria-labelledby="register-heading">
          <div className="auth-card-head">
            <h1 id="register-heading">创建 Dashy 账号</h1>
            <p className="auth-intro">注册即赠免费试写额度，直接进入工作台开写。</p>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            {error && <div className="auth-error" role="alert">{error}</div>}

            <div className="auth-field">
              <label htmlFor="username">用户名</label>
              <Input
                id="username"
                type="text"
                autoComplete="username"
                placeholder="例如：街巷笔记"
                value={username}
                onChange={e => setUsername(e.target.value)}
                aria-describedby="username-hint"
                required
              />
              <small id="username-hint">2–32 个字符，可用汉字、字母、数字、下划线或连字符</small>
            </div>

            {emailEnabled && (
              <>
                <div className="auth-field">
                  <label htmlFor="email">邮箱{emailRequired ? "" : "（可选，用于找回密码）"}</label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    placeholder="例如：123456@qq.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required={emailRequired}
                  />
                </div>
                <div className="auth-field">
                  <label htmlFor="verificationCode">邮箱验证码</label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <Input
                      id="verificationCode"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="输入 6 位数字验证码"
                      value={verificationCode}
                      onChange={e => setVerificationCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      required={emailRequired || Boolean(email.trim())}
                    />
                    <Button
                      variant="secondary"
                      type="button"
                      disabled={sendingCode || cooldown > 0 || !email.trim()}
                      onClick={() => void handleSendCode()}
                      style={{ whiteSpace: "nowrap", flexShrink: 0 }}
                    >
                      {sendingCode ? "发送中…" : cooldown > 0 ? `${cooldown}s 后重试` : "获取验证码"}
                    </Button>
                  </div>
                  {codeNotice && <small style={{ color: "var(--brand-700, #047857)" }}>{codeNotice}</small>}
                </div>
              </>
            )}

            <div className="auth-field">
              <label htmlFor="password">密码</label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                placeholder="至少 6 个字符"
                value={password}
                onChange={e => setPassword(e.target.value)}
                aria-describedby="password-hint"
                required
              />
              <small id="password-hint">至少 6 个字符</small>
            </div>

            <div className="auth-field">
              <label htmlFor="confirm">确认密码</label>
              <Input
                id="confirm"
                type="password"
                autoComplete="new-password"
                placeholder="再次输入密码"
                value={confirm}
                onChange={e => setConfirm(e.target.value)}
                required
              />
            </div>

            <Button variant="brand" className="auth-submit" type="submit" disabled={loading}>
              {loading ? "注册中..." : "创建账号"}
            </Button>
          </form>

          <p className="auth-footer">
            已有账号？<Link to="/login">立即登录</Link>
          </p>
        </section>
      </main>
    </div>
  )
}
