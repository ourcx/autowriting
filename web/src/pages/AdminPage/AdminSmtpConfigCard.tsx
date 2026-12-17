import { useEffect, useState } from "react"
import { Mail, Send, Save, CheckCircle2, AlertCircle, Loader2, Trash2, KeyRound } from "lucide-react"
import Button from "../../components/Button/Button"
import { Checkbox, Input } from "../../components/FormControls/FormControls"
import { toast } from "../../components/Toast/Toast"
import {
  extractErrorMessage,
  fetchAdminSmtpConfig,
  saveAdminSmtpConfig,
  testAdminSmtpConfig,
  type MaskedSmtpConfig,
} from "../../utils/apiHelpers"

export default function AdminSmtpConfigCard() {
  const [config, setConfig] = useState<MaskedSmtpConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  const [enabled, setEnabled] = useState(true)
  const [requireOnRegister, setRequireOnRegister] = useState(true)
  const [host, setHost] = useState("smtp.qq.com")
  const [port, setPort] = useState("465")
  const [user, setUser] = useState("")
  const [fromName, setFromName] = useState("Dashy")
  const [passInput, setPassInput] = useState("")
  const [clearPass, setClearPass] = useState(false)
  const [testTo, setTestTo] = useState("")
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null)

  function hydrate(cfg: MaskedSmtpConfig) {
    setConfig(cfg)
    setEnabled(cfg.enabled)
    setRequireOnRegister(cfg.requireOnRegister)
    setHost(cfg.host || "smtp.qq.com")
    setPort(String(cfg.port || 465))
    setUser(cfg.user || "")
    setFromName(cfg.fromName || "Dashy")
    setPassInput("")
    setClearPass(false)
    if (!testTo && cfg.user) setTestTo(cfg.user)
  }

  useEffect(() => {
    setLoading(true)
    void fetchAdminSmtpConfig()
      .then(hydrate)
      .catch(() => toast.error("读取邮箱 SMTP 配置失败"))
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleSave() {
    setSaving(true)
    setTestResult(null)
    try {
      const saved = await saveAdminSmtpConfig({
        enabled,
        requireOnRegister,
        host: host.trim() || "smtp.qq.com",
        port: Number.parseInt(port, 10) || 465,
        user: user.trim(),
        fromName: fromName.trim() || "Dashy",
        ...(passInput.trim() ? { pass: passInput.trim() } : {}),
        ...(clearPass ? { clearPass: true } : {}),
      })
      hydrate(saved)
      toast.success("QQ 邮箱 SMTP 配置已加密保存")
    } catch (err) {
      toast.error(extractErrorMessage(err, "保存邮箱配置失败"))
    } finally {
      setSaving(false)
    }
  }

  async function handleTest() {
    const target = testTo.trim() || user.trim()
    if (!target) {
      toast.warn("请先填写测试收件邮箱")
      return
    }
    setTesting(true)
    setTestResult(null)
    try {
      const res = await testAdminSmtpConfig(target)
      setTestResult(res)
      if (res.ok) toast.success(res.msg)
      else toast.error(res.msg)
    } catch (err) {
      const msg = extractErrorMessage(err, "测试邮件发送失败")
      setTestResult({ ok: false, msg })
      toast.error(msg)
    } finally {
      setTesting(false)
    }
  }

  return (
    <section className="admin-smtp-card" aria-label="QQ 邮箱验证码 SMTP 配置">
      <header className="admin-smtp-head">
        <div className="admin-smtp-title-wrap">
          <span className="admin-smtp-icon" aria-hidden="true">
            <Mail size={16} />
          </span>
          <div>
            <h2 className="admin-smtp-title">QQ 邮箱验证码（SMTP）</h2>
            <p className="admin-smtp-desc">
              用于新用户注册验证、忘记密码重置与安全邮箱绑定，授权码在服务端 AES-256 加密托管。
            </p>
          </div>
        </div>
        <span className={`admin-smtp-badge ${config?.ready ? "is-ready" : ""}`}>
          <span className="admin-smtp-badge-dot" aria-hidden="true" />
          {loading ? "加载中…" : config?.ready ? "已启用" : "未启用"}
        </span>
      </header>

      {!loading && (
        <div className="admin-smtp-body">
          <div className="admin-smtp-switches">
            <Checkbox checked={enabled} onCheckedChange={setEnabled} className="admin-smtp-switch">
              启用邮箱验证码服务
            </Checkbox>
            <Checkbox checked={requireOnRegister} onCheckedChange={setRequireOnRegister} className="admin-smtp-switch">
              注册强制校验邮箱验证码（防刷试用额度）
            </Checkbox>
          </div>

          <div className="admin-smtp-grid admin-smtp-grid--primary">
            <div className="admin-smtp-field">
              <div className="admin-smtp-label-row">
                <label className="admin-smtp-label" htmlFor="smtp-user">发件 QQ 邮箱</label>
              </div>
              <Input
                id="smtp-user"
                type="email"
                placeholder="例如：123456@qq.com"
                value={user}
                onChange={e => setUser(e.target.value)}
              />
            </div>

            <div className="admin-smtp-field">
              <div className="admin-smtp-label-row">
                <label className="admin-smtp-label" htmlFor="smtp-pass">SMTP 授权码（16 位）</label>
                {config?.passConfigured && (
                  <span className={`admin-smtp-secret-pill ${clearPass ? "is-clearing" : "is-set"}`}>
                    <KeyRound size={11} aria-hidden="true" />
                    {clearPass ? "保存后将清除" : `已保存 (${config.passMasked})`}
                  </span>
                )}
              </div>
              <div className="admin-smtp-secret-row">
                <Input
                  id="smtp-pass"
                  type="password"
                  autoComplete="new-password"
                  placeholder={config?.passConfigured ? "留空保持原授权码不变，输入新值覆盖" : "QQ 邮箱设置 → 账户 → 开启 SMTP 获取"}
                  value={passInput}
                  onChange={e => { setPassInput(e.target.value); if (e.target.value.trim()) setClearPass(false) }}
                />
                {config?.passConfigured && (
                  <Button
                    variant="secondary"
                    type="button"
                    className="admin-smtp-clear-btn"
                    onClick={() => { setClearPass(v => !v); setPassInput("") }}
                    title={clearPass ? "撤销清除" : "清除授权码"}
                    aria-label={clearPass ? "撤销清除授权码" : "清除授权码"}
                  >
                    <Trash2 size={14} />
                  </Button>
                )}
              </div>
            </div>
          </div>

          <div className="admin-smtp-grid admin-smtp-grid--server">
            <div className="admin-smtp-field">
              <div className="admin-smtp-label-row">
                <label className="admin-smtp-label" htmlFor="smtp-host">SMTP 服务器</label>
              </div>
              <Input
                id="smtp-host"
                value={host}
                onChange={e => setHost(e.target.value)}
                placeholder="smtp.qq.com"
              />
            </div>

            <div className="admin-smtp-field">
              <div className="admin-smtp-label-row">
                <label className="admin-smtp-label" htmlFor="smtp-port">端口（SSL）</label>
              </div>
              <Input
                id="smtp-port"
                type="number"
                value={port}
                onChange={e => setPort(e.target.value)}
                placeholder="465"
              />
            </div>

            <div className="admin-smtp-field">
              <div className="admin-smtp-label-row">
                <label className="admin-smtp-label" htmlFor="smtp-from">发件人名称</label>
              </div>
              <Input
                id="smtp-from"
                value={fromName}
                onChange={e => setFromName(e.target.value)}
                placeholder="Dashy"
              />
            </div>
          </div>

          {testResult && (
            <div className={`admin-smtp-feedback ${testResult.ok ? "is-ok" : "is-err"}`}>
              {testResult.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
              <span>{testResult.msg}</span>
            </div>
          )}

          <footer className="admin-smtp-footer">
            <div className="admin-smtp-test-group">
              <Input
                type="email"
                className="admin-smtp-test-input"
                placeholder="测试收件邮箱（默认发给自己）"
                value={testTo}
                onChange={e => setTestTo(e.target.value)}
              />
              <Button variant="secondary" type="button" disabled={testing || saving} onClick={() => void handleTest()}>
                {testing ? <Loader2 size={14} className="ap-spin" /> : <Send size={14} />}
                {testing ? "发送中…" : "发测试邮件"}
              </Button>
            </div>
            <Button variant="brand" type="button" disabled={saving} onClick={() => void handleSave()}>
              {saving ? <Loader2 size={14} className="ap-spin" /> : <Save size={14} />}
              {saving ? "保存中…" : "保存邮箱配置"}
            </Button>
          </footer>
        </div>
      )}
    </section>
  )
}
