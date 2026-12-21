import { useState, type FormEvent } from "react"
import { Link, useNavigate } from "react-router-dom"
import { Eye, EyeOff } from "lucide-react"
import BrandMark from "../../components/BrandMark/BrandMark"
import Button from "../../components/Button/Button"
import { Input } from "../../components/FormControls/FormControls"
import { login } from "../../store/useAuth"
import { extractErrorMessage } from "../../utils/apiHelpers"
import "./MobileLoginPage.css"

export default function MobileLoginPage() {
  const navigate = useNavigate()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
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
      setError(extractErrorMessage(err, "登录失败，请重试"))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="m-login-page">
      <main className="m-login-main">
        <header className="m-login-hero">
          <div className="m-login-brand-wrap">
            <BrandMark size={56} className="m-login-brand-mark" />
          </div>
          <h1 className="m-login-title">Dashy</h1>
          <p className="m-login-subtitle">从灵感写稿到公众号草稿，掌上随时继续</p>
        </header>

        <section className="m-login-card" aria-label="账号登录">
          <form className="m-login-form" onSubmit={handleSubmit}>
            {error && (
              <div className="m-login-error" role="alert">
                {error}
              </div>
            )}

            <div className="m-login-field">
              <label className="m-login-label" htmlFor="mobile-login-username">
                用户名 / 邮箱
              </label>
              <Input
                id="mobile-login-username"
                className="m-login-input"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="输入用户名或已绑定邮箱"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>

            <div className="m-login-field">
              <label className="m-login-label" htmlFor="mobile-login-password">
                密码
              </label>
              <div className="m-login-password-wrap">
                <Input
                  id="mobile-login-password"
                  className="m-login-input m-login-input-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="输入登录密码"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <Button
                  variant="plain"
                  className="m-login-eye-btn"
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </Button>
              </div>
            </div>

            <Button
              variant="brand"
              type="submit"
              className="m-login-submit"
              disabled={loading || !username.trim() || !password}
            >
              {loading ? "登录中..." : "登录"}
            </Button>
          </form>
        </section>

        <p className="m-login-footer">
          还没有账号？
          <Link className="m-login-register-link" to="/register">
            去注册
          </Link>
        </p>
      </main>
    </div>
  )
}
