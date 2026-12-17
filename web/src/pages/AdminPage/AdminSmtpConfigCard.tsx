import { useEffect, useState } from "react"
import { Mail, Send, Save, CheckCircle2, AlertCircle, Loader2, Trash2 } from "lucide-react"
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
    <section
      aria-label="QQ 邮箱验证码 SMTP 配置"
      style={{
        marginTop: 24,
        padding: 20,
        background: "var(--color-surface, #fff)",
        border: "1px solid var(--border-subtle, #e5e7eb)",
        borderRadius: 12,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Mail size={16} />
          <div>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>QQ 邮箱验证码（SMTP）</h2>
            <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "var(--color-muted, #6b7280)" }}>
              开启后支持注册邮箱验证、忘记密码重置及账号绑定安全邮箱；授权码服务端 AES-256 加密托管。
            </p>
          </div>
        </div>
        <span
          style={{
            fontSize: 12,
            padding: "3px 10px",
            borderRadius: 999,
            background: config?.ready ? "#ecfdf5" : "#f3f4f6",
            color: config?.ready ? "#047857" : "#6b7280",
            fontWeight: 500,
            whiteSpace: "nowrap",
          }}
        >
          {loading ? "加载中…" : config?.ready ? "已就绪" : "未启用"}
        </span>
      </div>

      {!loading && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 18 }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer" }}>
              <Checkbox checked={enabled} onChange={e => setEnabled(e.target.checked)} />
              <span>启用邮箱验证码服务</span>
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer" }}>
              <Checkbox checked={requireOnRegister} onChange={e => setRequireOnRegister(e.target.checked)} />
              <span>新用户注册强制校验邮箱验证码（推荐，防批量刷试用额度）</span>
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
              <span>发件 QQ 邮箱</span>
              <Input
                type="email"
                placeholder="例如：123456@qq.com"
                value={user}
                onChange={e => setUser(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
              <span>
                QQ 邮箱 SMTP 授权码（16 位）
                {config?.passConfigured && !clearPass ? ` · 已保存 (${config.passMasked})` : ""}
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                <Input
                  type="password"
                  autoComplete="new-password"
                  placeholder={config?.passConfigured ? "留空保持原授权码不变" : "在 QQ 邮箱设置→账户→开启 SMTP 获取"}
                  value={passInput}
                  onChange={e => { setPassInput(e.target.value); if (e.target.value.trim()) setClearPass(false) }}
                />
                {config?.passConfigured && (
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => { setClearPass(v => !v); setPassInput("") }}
                    title={clearPass ? "撤销清除" : "清除授权码"}
                  >
                    <Trash2 size={14} />
                  </Button>
                )}
              </div>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
              <span>SMTP 服务器</span>
              <Input value={host} onChange={e => setHost(e.target.value)} placeholder="smtp.qq.com" />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
              <span>端口（SSL 默认 465）</span>
              <Input type="number" value={port} onChange={e => setPort(e.target.value)} placeholder="465" />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
              <span>发件人名称</span>
              <Input value={fromName} onChange={e => setFromName(e.target.value)} placeholder="Dashy" />
            </label>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", paddingTop: 4 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flex: "1 1 260px", maxWidth: 420 }}>
              <Input
                type="email"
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
          </div>

          {testResult && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12.5,
                padding: "8px 12px",
                borderRadius: 8,
                background: testResult.ok ? "#ecfdf5" : "#fef2f2",
                color: testResult.ok ? "#065f46" : "#991b1b",
              }}
            >
              {testResult.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
              <span>{testResult.msg}</span>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
