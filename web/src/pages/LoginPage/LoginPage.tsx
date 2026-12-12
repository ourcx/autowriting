import { useState, type FormEvent } from "react"
import { useNavigate, Link } from "react-router-dom"
import { CheckCircle2 } from "lucide-react"
import { Input } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
import { login } from "../../store/useAuth"
import "./LoginPage.css"

export default function LoginPage() {
  const navigate = useNavigate()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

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
            <h1 id="login-heading">登录 Dashy</h1>
            <p className="auth-intro">输入你的账号信息，回到上次编辑的稿件。</p>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            {error && <div className="auth-error" role="alert">{error}</div>}

            <div className="auth-field">
              <label htmlFor="username">用户名</label>
              <Input
                id="username"
                type="text"
                autoComplete="username"
                placeholder="输入用户名"
                value={username}
                onChange={e => setUsername(e.target.value)}
                required
              />
            </div>

            <div className="auth-field">
              <label htmlFor="password">密码</label>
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

          <p className="auth-footer">
            还没有账号？<Link to="/register">去注册</Link>
          </p>
        </section>
      </main>
    </div>
  )
}
