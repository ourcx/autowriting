import { useEffect, useRef, useState } from "react"
import { CheckCircle2, Loader2, QrCode, Smartphone, Unlink } from "lucide-react"
import type { HostedPlatform, PlatformSessionPublicStatus } from "../../../shared/platformSession"
import {
  cancelPlatformQrLogin,
  deletePlatformSession,
  extractErrorMessage,
  fetchPlatformSessionStatus,
  pollPlatformQrLogin,
  sendPlatformSmsCode,
  startPlatformQrLogin,
  verifyPlatformSmsCode,
} from "../../utils/apiHelpers"
import Button from "../Button/Button"
import { Input } from "../FormControls/FormControls"
import { toast } from "../Toast/Toast"
import "./PlatformAuthPanel.css"

export interface PlatformAuthPanelProps {
  platform: HostedPlatform
  platformLabel: string
  onConnected?: (session: PlatformSessionPublicStatus) => void
  onDisconnected?: () => void
}

export default function PlatformAuthPanel({
  platform,
  platformLabel,
  onConnected,
  onDisconnected,
}: PlatformAuthPanelProps) {
  const [mode, setMode] = useState<"qr" | "sms">("qr")
  const [session, setSession] = useState<PlatformSessionPublicStatus | null>(null)
  const [qrLoading, setQrLoading] = useState(false)
  const [qrLoginId, setQrLoginId] = useState<string | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string>("")
  const [qrMessage, setQrMessage] = useState<string>("")
  const [qrPhase, setQrPhase] = useState<string>("idle")

  const [phone, setPhone] = useState("")
  const [smsCode, setSmsCode] = useState("")
  const [smsLoginId, setSmsLoginId] = useState<string | null>(null)
  const [smsBusy, setSmsBusy] = useState(false)
  const [smsMessage, setSmsMessage] = useState("")

  const pollTimerRef = useRef<number | null>(null)

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }

  useEffect(() => {
    let active = true
    fetchPlatformSessionStatus(platform)
      .then(status => {
        if (active) setSession(status)
      })
      .catch(() => {})
    return () => {
      active = false
      stopPolling()
    }
  }, [platform])

  const handleStartQr = async () => {
    stopPolling()
    setQrLoading(true)
    setQrMessage("")
    try {
      const started = await startPlatformQrLogin(platform)
      setQrLoginId(started.loginId)
      setQrDataUrl(started.qrDataUrl)
      setQrMessage(started.message)
      setQrPhase(started.status)

      pollTimerRef.current = window.setInterval(async () => {
        try {
          const polled = await pollPlatformQrLogin(platform, started.loginId)
          setQrPhase(polled.status)
          setQrMessage(polled.message)
          if (polled.status === "connected" && polled.session) {
            stopPolling()
            setSession(polled.session)
            setQrLoginId(null)
            setQrDataUrl("")
            toast.success(`${platformLabel}扫码登录成功，已启用服务端加密托管`)
            onConnected?.(polled.session)
          } else if (polled.status === "expired" || polled.status === "error" || polled.status === "cancelled") {
            stopPolling()
            setQrLoginId(null)
          }
        } catch {
          // 忽略单次轮询失败
        }
      }, 1500)
    } catch (error) {
      toast.error(extractErrorMessage(error, `获取${platformLabel}登录二维码失败`))
    } finally {
      setQrLoading(false)
    }
  }

  const handleCancelQr = async () => {
    stopPolling()
    if (qrLoginId) {
      await cancelPlatformQrLogin(platform, qrLoginId).catch(() => {})
    }
    setQrLoginId(null)
    setQrDataUrl("")
    setQrPhase("idle")
    setQrMessage("")
  }

  const handleSendSms = async () => {
    if (!/^1[3-9]\d{9}$/.test(phone.trim())) {
      toast.warn("请输入正确的 11 位手机号")
      return
    }
    setSmsBusy(true)
    setSmsMessage("")
    try {
      const res = await sendPlatformSmsCode(platform, phone.trim())
      setSmsMessage(res.message)
      if (res.status === "code_sent" && res.loginId) {
        setSmsLoginId(res.loginId)
        toast.success("短信验证码已发送，请查收")
      } else if (res.status === "captcha_required") {
        toast.warn(res.message)
        setMode("qr")
      }
    } catch (error) {
      const msg = extractErrorMessage(error, "发送验证码失败")
      setSmsMessage(msg)
      toast.error(msg)
    } finally {
      setSmsBusy(false)
    }
  }

  const handleVerifySms = async () => {
    if (!smsLoginId) {
      toast.warn("请先发送短信验证码")
      return
    }
    if (!/^\d{4,8}$/.test(smsCode.trim())) {
      toast.warn("请输入 4-8 位短信验证码")
      return
    }
    setSmsBusy(true)
    try {
      const res = await verifyPlatformSmsCode(platform, smsLoginId, smsCode.trim())
      setSmsMessage(res.message)
      if (res.status === "connected" && res.session) {
        setSession(res.session)
        setSmsLoginId(null)
        setSmsCode("")
        toast.success(`${platformLabel}验证码登录成功`)
        onConnected?.(res.session)
      }
    } catch (error) {
      const msg = extractErrorMessage(error, "验证码登录失败")
      setSmsMessage(msg)
      toast.error(msg)
    } finally {
      setSmsBusy(false)
    }
  }

  const handleDisconnect = async () => {
    try {
      const cleared = await deletePlatformSession(platform)
      setSession(cleared)
      toast.info(`已断开${platformLabel}服务端托管会话`)
      onDisconnected?.()
    } catch (error) {
      toast.error(extractErrorMessage(error, "断开连接失败"))
    }
  }

  return (
    <div className="pap-box">
      <div className="pap-head">
        <div className="pap-tabs" role="tablist" aria-label={`${platformLabel}登录方式`}>
          <Button
            variant="plain"
            type="button"
            role="tab"
            aria-selected={mode === "qr"}
            className={`pap-tab${mode === "qr" ? " is-active" : ""}`}
            onClick={() => setMode("qr")}
          >
            <QrCode size={13} />
            扫码登录
          </Button>
          <Button
            variant="plain"
            type="button"
            role="tab"
            aria-selected={mode === "sms"}
            className={`pap-tab${mode === "sms" ? " is-active" : ""}`}
            onClick={() => setMode("sms")}
          >
            <Smartphone size={13} />
            手机验证码登录
          </Button>
        </div>

        {session?.connected && (
          <div className="pap-connected-badge">
            <CheckCircle2 size={13} />
            <span>
              已托管：{session.accountName || `${session.cookieCount} 项凭据`}
            </span>
            <Button variant="plain" className="pap-disconnect-btn" onClick={() => void handleDisconnect()}>
              <Unlink size={12} />
              断开
            </Button>
          </div>
        )}
      </div>

      {mode === "qr" ? (
        <div className="pap-qr-body">
          {qrDataUrl ? (
            <div className="pap-qr-stage">
              <img src={qrDataUrl} alt={`${platformLabel}登录二维码`} className="pap-qr-img" />
              <div className="pap-qr-info">
                <p className="pap-msg">{qrMessage || `请使用${platformLabel} App 扫码确认`}</p>
                <div className="pap-qr-actions">
                  <Button variant="secondary" disabled={qrLoading} onClick={() => void handleStartQr()}>
                    刷新二维码
                  </Button>
                  <Button variant="ghost" onClick={() => void handleCancelQr()}>
                    取消
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="pap-qr-idle">
              <p className="pap-msg">
                {qrPhase === "expired"
                  ? "二维码已过期，点击重新生成。"
                  : `使用${platformLabel} App 扫码登录，凭证将自动加密托管到服务端，无需手动导出 Cookie。`}
              </p>
              <Button variant="brand" disabled={qrLoading} onClick={() => void handleStartQr()}>
                {qrLoading ? <Loader2 size={14} className="pap-spin" /> : <QrCode size={14} />}
                {qrLoading ? "正在生成二维码…" : `获取${platformLabel}登录二维码`}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="pap-sms-body">
          <div className="pap-sms-row">
            <Input
              type="tel"
              value={phone}
              maxLength={11}
              onChange={e => setPhone(e.target.value)}
              placeholder={`输入${platformLabel}绑定手机号`}
            />
            <Button variant="secondary" disabled={smsBusy || !phone.trim()} onClick={() => void handleSendSms()}>
              {smsBusy && !smsLoginId ? <Loader2 size={13} className="pap-spin" /> : null}
              发送验证码
            </Button>
          </div>
          {smsLoginId && (
            <div className="pap-sms-row">
              <Input
                value={smsCode}
                maxLength={8}
                onChange={e => setSmsCode(e.target.value)}
                placeholder="输入收到的短信验证码"
              />
              <Button variant="brand" disabled={smsBusy || !smsCode.trim()} onClick={() => void handleVerifySms()}>
                {smsBusy ? <Loader2 size={13} className="pap-spin" /> : null}
                确认登录
              </Button>
            </div>
          )}
          {smsMessage && <p className="pap-msg">{smsMessage}</p>}
        </div>
      )}
    </div>
  )
}
