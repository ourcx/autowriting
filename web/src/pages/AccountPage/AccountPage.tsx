import { Checkbox, Collapse, Input, SelectField, Textarea } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
import { ClipboardEvent, FormEvent, useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import {
  AlertCircle, BarChart3, BookOpen, Brain, Check, CheckCircle2, ClipboardPaste, Copy, Database, Download, Eye, EyeOff,
  ExternalLink, FileText, GitBranch, Link2, Link2Off, Loader2, Newspaper, QrCode, RefreshCw, Save, ShieldCheck, Sparkles, Terminal, Upload, Zap,
} from "lucide-react"
import WorkspaceLayout from "../../layouts/WorkspaceLayout"
import PlatformAuthPanel from "../../components/PlatformAuthPanel/PlatformAuthPanel"
import {
  analyzeCreatorPersona, bindAccountEmail, cancelWechatQrLogin, deleteWechatSession, exportUserAssetsBundle, extractErrorMessage,
  fetchCreatorWritingProfile, fetchEmailAuthStatus, fetchGlobalMemory, fetchToutiaoAccount, fetchWechatAccount,
  fetchWechatPublishedForPersona, fetchWechatSessionStatus, fetchWritingAssetOverview,
  importHistoryArticles, importUserAssetsBundle, importWechatSessionCookies, pollWechatQrLogin, saveCreatorWritingProfile, saveGlobalMemory,
  sendBindEmailCode, startWechatQrLogin, syncWechatHistoryArticles, triggerWechatSessionKeepAlive, updateWechatSessionSettings,
  type PersonaPublishedArticle, type ToutiaoAccount, type WechatAccount, type WritingAssetOverview,
} from "../../utils/apiHelpers"
import {
  EMPTY_WECHAT_SESSION_STATUS,
  WECHAT_KEEPALIVE_INTERVAL_OPTIONS,
  type WechatQrLoginPhase,
  type WechatSessionPublicStatus,
} from "../../../shared/wechatSession"
import { loadAIConfig } from "../../utils/aiConfig"
import { toast } from "../../components/Toast/Toast"
import {
  EMPTY_CREATOR_WRITING_PROFILE,
  WRITING_DNA_LAYER_LABELS,
  type CreatorFeedbackLayer,
  type CreatorPersona,
  type CreatorWritingProfile,
  type PublishingPlatform,
} from "../../../shared/contentProduction"
import {
  clearToutiaoCookies, clearWechatCredentials, getWechatHeaders,
  hasToutiaoCookies, loadToutiaoCookies, loadWechatCredentials,
  clearXiaohongshuCookies, hasXiaohongshuCookies,
  saveToutiaoCookies, saveWechatCredentials, saveXiaohongshuCookies,
  clearWechatAnalyticsCookies, hasWechatAnalyticsCookies,
  loadWechatAnalyticsCookies,
} from "../../utils/accountBindings"
import { updateAuthUserEmail, useAuth } from "../../store/useAuth"
import { articleEditorUrl } from "../../utils/articleNavigation"
import {
  cookieInputSourceLabel,
  normalizePlatformCookieInput,
  type CookiePlatform,
  type NormalizedCookieInput,
} from "../../utils/platformCookieInput"
import "./AccountPage.css"

type Platform = "wechat" | "toutiao" | "xiaohongshu"
type ConnectionDrawer = "wechat-draft" | "wechat-analytics" | "toutiao" | "xiaohongshu" | "mcp" | null
type WritingSection = "persona" | "dna" | "memory" | "sources" | "decisions"
type WritingProfileTextField =
  | "preferredStructure"
  | "anglePreference"
  | "materialPreference"
  | "stance"
  | "visualStyle"

const COOKIE_PLATFORM_DETAILS: Record<CookiePlatform, { label: string; url: string; host: string }> = {
  wechat: { label: "微信公众平台", url: "https://mp.weixin.qq.com", host: "mp.weixin.qq.com" },
  toutiao: { label: "头条创作中心", url: "https://mp.toutiao.com/profile_v4/index", host: "mp.toutiao.com" },
  xiaohongshu: { label: "小红书创作服务平台", url: "https://creator.xiaohongshu.com", host: "creator.xiaohongshu.com" },
}

interface CookieImportFieldProps {
  id: string
  platform: CookiePlatform
  value: string
  onChange: (value: string) => void
  onInput: () => void
}

function CookieImportField({ id, platform, value, onChange, onInput }: CookieImportFieldProps) {
  const [recognized, setRecognized] = useState<NormalizedCookieInput | null>(null)
  const details = COOKIE_PLATFORM_DETAILS[platform]

  useEffect(() => {
    if (!value) setRecognized(null)
  }, [value])

  const applyInput = useCallback((raw: string) => {
    const normalized = normalizePlatformCookieInput(raw, platform)
    onChange(normalized.cookiesJson)
    onInput()
    setRecognized(normalized)
    return normalized
  }, [onChange, onInput, platform])

  async function pasteFromClipboard() {
    if (!navigator.clipboard?.readText) {
      toast.warn("当前浏览器不支持读取剪贴板，请在输入框中直接粘贴")
      return
    }
    try {
      const normalized = applyInput(await navigator.clipboard.readText())
      toast.success(`已识别 ${normalized.count} 项 Cookie`)
    } catch (error) {
      toast.warn(error instanceof Error ? error.message : "剪贴板内容无法识别")
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = event.clipboardData.getData("text")
    try {
      applyInput(pasted)
      event.preventDefault()
    } catch (error) {
      setRecognized(null)
      if (/^\s*curl(?:\s|$)/i.test(pasted)) {
        event.preventDefault()
        toast.warn(error instanceof Error ? error.message : "cURL 中没有找到 Cookie")
      }
    }
  }

  return (
    <div className="ap-cookie-field">
      <div className="ap-cookie-field-head">
        <label htmlFor={id}>登录信息</label>
        <Button variant="plain" type="button" className="ap-cookie-paste" onClick={() => void pasteFromClipboard()}>
          <ClipboardPaste size={14} />从剪贴板粘贴
        </Button>
      </div>
      <Textarea
        id={id}
        value={value}
        onChange={event => {
          onChange(event.target.value)
          onInput()
          setRecognized(null)
        }}
        onPaste={handlePaste}
        placeholder="粘贴“复制为 cURL”的内容，也兼容 Cookie 请求头或 JSON"
        rows={4}
        spellCheck={false}
      />
      <div className="ap-cookie-meta" aria-live="polite">
        {recognized
          ? <span className="ap-cookie-recognized"><CheckCircle2 size={13} />已识别 {cookieInputSourceLabel(recognized.source)}，共 {recognized.count} 项</span>
          : <span>支持 cURL、Cookie 请求头和 Cookie-Editor JSON</span>}
      </div>
      <Collapse className="ap-cookie-help" label={<>无需安装插件，查看复制步骤</>}>
        <ol>
          <li>在电脑浏览器登录 <a href={details.url} target="_blank" rel="noreferrer">{details.label}<ExternalLink size={12} /></a></li>
          <li>按 <kbd>F12</kbd>（Mac 按 <kbd>⌥⌘I</kbd>）打开开发者工具，选择 Network 后刷新页面</li>
          <li>右键任一发往 <code>{details.host}</code> 的请求，选择 Copy → Copy as cURL</li>
          <li>回到这里点击“从剪贴板粘贴”，系统只提取 Cookie，其他请求头会被丢弃</li>
        </ol>
      </Collapse>
    </div>
  )
}

function formatNumber(value: number | null): string {
  return value === null ? "—" : value.toLocaleString("zh-CN")
}

function feedbackLayerLabel(layer: CreatorFeedbackLayer): string {
  return layer === "general" ? "综合取舍" : WRITING_DNA_LAYER_LABELS[layer]
}

function AccountAvatar({ name, imageUrl, platform }: { name: string; imageUrl: string | null; platform: Platform }) {
  if (imageUrl) return <img className="ap-avatar" src={imageUrl} alt={`${name}的${platform === "wechat" ? "微信公众号" : platform === "toutiao" ? "今日头条" : "小红书"}头像`} />
  return <div className={`ap-avatar ap-avatar--${platform}`}>{name.slice(0, 1) || "?"}</div>
}

export default function AccountPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user } = useAuth()
  const [wechatAccount, setWechatAccount] = useState<WechatAccount | null>(null)
  const [toutiaoAccount, setToutiaoAccount] = useState<ToutiaoAccount | null>(null)
  const [wechatLoading, setWechatLoading] = useState(false)
  const [toutiaoLoading, setToutiaoLoading] = useState(false)
  const [checkingConnections, setCheckingConnections] = useState(false)
  const [wechatError, setWechatError] = useState("")
  const [toutiaoError, setToutiaoError] = useState("")
  const [wechatBound, setWechatBound] = useState(() => !!loadWechatCredentials())
  const [toutiaoBound, setToutiaoBound] = useState(hasToutiaoCookies)
  const [xiaohongshuBound, setXiaohongshuBound] = useState(hasXiaohongshuCookies)
  const [wechatAnalyticsBound, setWechatAnalyticsBound] = useState(false)
  const [appId, setAppId] = useState("")
  const [appSecret, setAppSecret] = useState("")
  const [showSecret, setShowSecret] = useState(false)
  const [cookies, setCookies] = useState("")
  const [bindingWechat, setBindingWechat] = useState(false)
  const [bindingToutiao, setBindingToutiao] = useState(false)
  const [xiaohongshuCookies, setXiaohongshuCookies] = useState("")
  const [xiaohongshuError, setXiaohongshuError] = useState("")
  const [mcpCopied, setMcpCopied] = useState(false)

  const mcpServerOrigin = typeof window !== "undefined" ? window.location.origin : "https://0oq8he.site"
  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        dashy: {
          command: "node",
          args: ["/path/to/autowriting/mcp-server/index.mjs"],
          env: {
            DASHY_URL: mcpServerOrigin,
            DASHY_AGENT_KEY: "<替换为服务端 AGENT_API_KEY>",
          },
        },
      },
    },
    null,
    2,
  )

  async function copyMcpConfig() {
    try {
      await navigator.clipboard.writeText(mcpConfigJson)
      setMcpCopied(true)
      toast.success("已复制 Dashy MCP 配置 JSON，粘贴到 Cursor / Claude / Antigravity 即可接入")
      window.setTimeout(() => setMcpCopied(false), 2200)
    } catch {
      toast.warn("复制失败，请手动选中下方 JSON 复制")
    }
  }
  const [wechatAnalyticsCookies, setWechatAnalyticsCookies] = useState("")
  const [wechatAnalyticsError, setWechatAnalyticsError] = useState("")
  const [bindingWechatAnalytics, setBindingWechatAnalytics] = useState(false)
  const [wechatSession, setWechatSession] = useState<WechatSessionPublicStatus>(EMPTY_WECHAT_SESSION_STATUS)
  const [keepingAlive, setKeepingAlive] = useState(false)
  const [updatingKeepAlive, setUpdatingKeepAlive] = useState(false)
  const [qrLoading, setQrLoading] = useState(false)
  const [qrSession, setQrSession] = useState<{
    loginId: string
    status: WechatQrLoginPhase
    qrDataUrl: string
    message: string
  } | null>(null)
  const qrLoginIdRef = useRef<string | null>(null)
  const [openDrawer, setOpenDrawer] = useState<ConnectionDrawer>(null)
  const [writingSection, setWritingSection] = useState<WritingSection>("persona")
  const [writingProfile, setWritingProfile] = useState<CreatorWritingProfile>(EMPTY_CREATOR_WRITING_PROFILE)
  const [globalMemory, setGlobalMemory] = useState("")
  const [assetOverview, setAssetOverview] = useState<WritingAssetOverview | null>(null)
  const [profileLoading, setProfileLoading] = useState(true)
  const [profileSaving, setProfileSaving] = useState(false)
  const [personaAnalyzing, setPersonaAnalyzing] = useState(false)
  const [personaAnalysisSources, setPersonaAnalysisSources] = useState("")
  const [exportingAssets, setExportingAssets] = useState(false)
  const [importingAssets, setImportingAssets] = useState(false)
  const [syncingWechatHistory, setSyncingWechatHistory] = useState(false)
  const [uploadingHistoryFiles, setUploadingHistoryFiles] = useState(false)
  const [emailServiceEnabled, setEmailServiceEnabled] = useState(false)
  const [bindEmailInput, setBindEmailInput] = useState("")
  const [bindEmailCode, setBindEmailCode] = useState("")
  const [sendingBindCode, setSendingBindCode] = useState(false)
  const [bindEmailCooldown, setBindEmailCooldown] = useState(0)
  const [bindingEmail, setBindingEmail] = useState(false)
  const assetImportInputRef = useRef<HTMLInputElement | null>(null)
  const historyFilesInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    void fetchEmailAuthStatus()
      .then(st => setEmailServiceEnabled(st.enabled))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (bindEmailCooldown <= 0) return
    const t = window.setInterval(() => {
      setBindEmailCooldown(prev => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(t)
  }, [bindEmailCooldown])

  async function handleSendBindEmailCode() {
    if (!bindEmailInput.trim()) {
      toast.warn("请先输入需要绑定的邮箱地址")
      return
    }
    setSendingBindCode(true)
    try {
      const res = await sendBindEmailCode(bindEmailInput.trim())
      setBindEmailCooldown(res.cooldownSeconds || 60)
      toast.success("验证码已发送至你的邮箱（10 分钟内有效）")
    } catch (err) {
      toast.error(extractErrorMessage(err, "发送验证码失败"))
    } finally {
      setSendingBindCode(false)
    }
  }

  async function handleBindAccountEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!bindEmailInput.trim()) {
      toast.warn("请输入邮箱地址")
      return
    }
    setBindingEmail(true)
    try {
      const res = await bindAccountEmail(bindEmailInput.trim(), bindEmailCode.trim() || undefined)
      updateAuthUserEmail(res.email)
      setBindEmailInput("")
      setBindEmailCode("")
      toast.success(`安全邮箱已绑定：${res.email}`)
    } catch (err) {
      toast.error(extractErrorMessage(err, "绑定邮箱失败"))
    } finally {
      setBindingEmail(false)
    }
  }

  async function handleSyncWechatHistoryAndLearn() {
    if (!loadWechatCredentials() && wechatSession.status !== "active") {
      setOpenDrawer("wechat-analytics")
      toast.info("请先扫码托管微信公众号，或绑定 AppID / AppSecret，再一键同步历史文章")
      return
    }
    setSyncingWechatHistory(true)
    try {
      const res = await syncWechatHistoryArticles(getWechatHeaders(), {
        includePublished: true,
        includeDrafts: true,
        limit: 20,
      })
      const warnSuffix = res.warnings.length > 0 ? `（提示：${res.warnings[0]}）` : ""
      toast.success(
        `已拉取已发布 ${res.fetchedPublished} 篇、草稿 ${res.fetchedDrafts} 篇：新入库 ${res.imported} 篇，跳过重复 ${res.skipped} 篇${warnSuffix}`,
      )
      const overview = await fetchWritingAssetOverview().catch(() => null)
      if (overview) setAssetOverview(overview)
      if (res.imported > 0 || res.fetchedPublished + res.fetchedDrafts > 0) {
        await analyzePersona()
      }
    } catch (error) {
      toast.error(extractErrorMessage(error, "同步公众号历史文章失败"))
    } finally {
      setSyncingWechatHistory(false)
    }
  }

  async function handleUploadHistoryFiles(files: FileList | null) {
    if (!files || files.length === 0) return
    setUploadingHistoryFiles(true)
    try {
      const items: Array<{ title: string; content: string }> = []
      for (const file of Array.from(files).slice(0, 50)) {
        const text = (await file.text()).trim()
        if (!text) continue
        const baseName = file.name.replace(/\.(md|markdown|txt)$/i, "").trim()
        items.push({ title: baseName, content: text })
      }
      if (items.length === 0) {
        toast.warn("未读取到有效文章正文，请选择非空的 .md 或 .txt 文件")
        return
      }
      const res = await importHistoryArticles(items)
      toast.success(`已导入 ${res.imported} 篇历史文章（跳过重复 ${res.skipped} 篇），正在让 AI 学习你的写作风格…`)
      const overview = await fetchWritingAssetOverview().catch(() => null)
      if (overview) setAssetOverview(overview)
      if (res.imported > 0) {
        await analyzePersona()
      }
    } catch (error) {
      toast.error(extractErrorMessage(error, "导入本地历史文章失败"))
    } finally {
      setUploadingHistoryFiles(false)
      if (historyFilesInputRef.current) historyFilesInputRef.current.value = ""
    }
  }

  async function handleExportUserAssets() {
    setExportingAssets(true)
    try {
      const bundle = await exportUserAssetsBundle()
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json;charset=utf-8" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      const stamp = new Date().toISOString().slice(0, 10)
      a.href = url
      a.download = `dashy-assets-${user?.username || "account"}-${stamp}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast.success(`已导出 ${bundle.articles.length} 篇文章、${bundle.customTemplates.length} 套自定义样式及写作档案`)
    } catch (error) {
      toast.error(extractErrorMessage(error, "导出个人资产失败"))
    } finally {
      setExportingAssets(false)
    }
  }

  async function handleImportAssetFile(file: File | null) {
    if (!file) return
    setImportingAssets(true)
    try {
      const text = await file.text()
      const parsed: unknown = JSON.parse(text)
      const result = await importUserAssetsBundle(parsed, false)
      toast.success(
        `导入完成：文章 +${result.articlesImported}（跳过 ${result.articlesSkipped}），样式 +${result.templatesImported}（跳过 ${result.templatesSkipped}）`,
      )
      const [profile, memory, overview] = await Promise.all([
        fetchCreatorWritingProfile().catch(() => null),
        fetchGlobalMemory().catch(() => null),
        fetchWritingAssetOverview().catch(() => null),
      ])
      if (profile) setWritingProfile(profile)
      if (typeof memory === "string") setGlobalMemory(memory)
      if (overview) setAssetOverview(overview)
    } catch (error) {
      toast.error(extractErrorMessage(error, "导入失败：请确认选择的是 Dashy 导出的 JSON 资产包"))
    } finally {
      setImportingAssets(false)
      if (assetImportInputRef.current) assetImportInputRef.current.value = ""
    }
  }

  const refreshWechat = useCallback(async () => {
    if (!loadWechatCredentials()) return
    setWechatLoading(true)
    setWechatError("")
    try {
      setWechatAccount(await fetchWechatAccount(getWechatHeaders()))
    } catch (error) {
      setWechatAccount(null)
      setWechatError(extractErrorMessage(error, "公众号数据加载失败"))
    } finally {
      setWechatLoading(false)
    }
  }, [])

  const refreshToutiao = useCallback(async (forceRefresh = false) => {
    const savedCookies = loadToutiaoCookies()
    if (!savedCookies) return
    setToutiaoLoading(true)
    setToutiaoError("")
    try {
      setToutiaoAccount(await fetchToutiaoAccount(savedCookies, forceRefresh))
    } catch (error) {
      setToutiaoAccount(null)
      setToutiaoError(extractErrorMessage(error, "今日头条数据加载失败"))
    } finally {
      setToutiaoLoading(false)
    }
  }, [])

  useEffect(() => {
    if (wechatBound) void refreshWechat()
    if (toutiaoBound) void refreshToutiao()
  }, [refreshToutiao, refreshWechat, toutiaoBound, wechatBound])

  useEffect(() => {
    Promise.all([
      fetchCreatorWritingProfile(),
      fetchGlobalMemory(),
    ])
      .then(([profile, memory]) => {
        setWritingProfile(profile)
        setGlobalMemory(memory)
      })
      .catch(error => toast.error(extractErrorMessage(error, "写作资产加载失败")))
      .finally(() => setProfileLoading(false))
    fetchWritingAssetOverview()
      .then(setAssetOverview)
      .catch(() => toast.warn("资产统计暂时无法读取，文风与长期背景仍可正常编辑"))
  }, [])

  const refreshWechatSession = useCallback(async () => {
    try {
      const status = await fetchWechatSessionStatus()
      setWechatSession(status)
    } catch {
      // 忽略首次读取失败，保留默认未连接态
    }
  }, [])

  useEffect(() => {
    setWechatAnalyticsBound(user ? hasWechatAnalyticsCookies(user.id) : false)
    if (user) void refreshWechatSession()
  }, [refreshWechatSession, user])

  // 轮询站内微信扫码登录状态，组件卸载时自动清理后端临时浏览器
  useEffect(() => {
    if (!qrSession || (qrSession.status !== "waiting_scan" && qrSession.status !== "scanned")) return
    const activeId = qrSession.loginId
    const timer = window.setInterval(() => {
      void pollWechatQrLogin(activeId)
        .then(res => {
          if (qrLoginIdRef.current !== activeId) return
          if (res.status === "connected") {
            qrLoginIdRef.current = null
            setQrSession(null)
            if (res.session) setWechatSession(res.session)
            else void refreshWechatSession()
            if (user) {
              clearWechatAnalyticsCookies(user.id)
              setWechatAnalyticsBound(false)
            }
            toast.success(res.message || "微信后台已连接并开启自动保活")
            return
          }
          setQrSession(prev => (prev && prev.loginId === activeId
            ? {
              ...prev,
              status: res.status,
              qrDataUrl: res.qrDataUrl || prev.qrDataUrl,
              message: res.message,
            }
            : prev))
        })
        .catch(() => {})
    }, 1800)
    return () => window.clearInterval(timer)
  }, [qrSession, refreshWechatSession, user])

  useEffect(() => {
    return () => {
      if (qrLoginIdRef.current) {
        void cancelWechatQrLogin(qrLoginIdRef.current).catch(() => {})
        qrLoginIdRef.current = null
      }
    }
  }, [])

  function toggleDrawer(panel: Exclude<ConnectionDrawer, null>) {
    if (openDrawer === "wechat-analytics" && qrLoginIdRef.current) {
      void handleCancelQrLogin()
    }
    setOpenDrawer(prev => (prev === panel ? null : panel))
  }

  async function handleStartQrLogin() {
    setQrLoading(true)
    setWechatAnalyticsError("")
    try {
      const started = await startWechatQrLogin()
      qrLoginIdRef.current = started.loginId
      setQrSession({
        loginId: started.loginId,
        status: started.status,
        qrDataUrl: started.qrDataUrl,
        message: started.message,
      })
    } catch (error) {
      setWechatAnalyticsError(extractErrorMessage(error, "无法获取微信登录二维码，请稍后重试"))
    } finally {
      setQrLoading(false)
    }
  }

  async function handleCancelQrLogin() {
    const activeId = qrLoginIdRef.current
    qrLoginIdRef.current = null
    setQrSession(null)
    if (activeId) {
      await cancelWechatQrLogin(activeId).catch(() => {})
    }
  }

  async function handleKeepAliveNow() {
    setKeepingAlive(true)
    setWechatAnalyticsError("")
    try {
      const res = await triggerWechatSessionKeepAlive()
      setWechatSession(res.session)
      if (res.ok) toast.success(res.message)
      else toast.warn(res.message)
    } catch (error) {
      const msg = extractErrorMessage(error, "会话续期检测失败")
      setWechatAnalyticsError(msg)
      toast.error(msg)
    } finally {
      setKeepingAlive(false)
    }
  }

  async function handleUpdateKeepAlive(patch: { keepAliveEnabled?: boolean; keepAliveIntervalHours?: number }) {
    setUpdatingKeepAlive(true)
    try {
      const updated = await updateWechatSessionSettings(patch)
      setWechatSession(updated)
      toast.success(updated.keepAliveEnabled
        ? `已开启定时保活（每 ${updated.keepAliveIntervalHours} 小时自动续期）`
        : "已暂停自动定时保活")
    } catch (error) {
      toast.error(extractErrorMessage(error, "更新保活设置失败"))
    } finally {
      setUpdatingKeepAlive(false)
    }
  }

  async function handleMigrateLocalCookieToServer() {
    if (!user) return
    const localRaw = loadWechatAnalyticsCookies(user.id)
    if (!localRaw) return
    setBindingWechatAnalytics(true)
    setWechatAnalyticsError("")
    try {
      const session = await importWechatSessionCookies(localRaw, { verify: true })
      setWechatSession(session)
      clearWechatAnalyticsCookies(user.id)
      setWechatAnalyticsBound(false)
      toast.success("已迁移至服务端加密托管，并开启自动定时保活")
    } catch (error) {
      setWechatAnalyticsError(extractErrorMessage(error, "本机旧 Cookie 已失效，请直接点击「微信扫码连接」"))
    } finally {
      setBindingWechatAnalytics(false)
    }
  }

  async function handleCheckConnections() {
    setCheckingConnections(true)
    try {
      const jobs: Array<Promise<void>> = []
      if (wechatBound) jobs.push(refreshWechat())
      if (toutiaoBound) jobs.push(refreshToutiao(true))
      if (wechatSession.connected) jobs.push(handleKeepAliveNow())
      else jobs.push(refreshWechatSession())
      if (jobs.length > 0) {
        await Promise.all(jobs)
        toast.success("已刷新平台连接状态")
      } else if (wechatAnalyticsBound || xiaohongshuBound) {
        toast.info("当前已连接的浏览器会话就绪")
      } else {
        toast.info("暂未连接发布平台，可点击下方按钮配置")
      }
    } finally {
      setCheckingConnections(false)
    }
  }

  function updateProfile<K extends keyof CreatorWritingProfile>(field: K, value: CreatorWritingProfile[K]) {
    setWritingProfile(previous => ({ ...previous, [field]: value }))
  }

  function updatePersona<K extends keyof CreatorPersona>(field: K, value: CreatorPersona[K]) {
    setWritingProfile(previous => ({
      ...previous,
      persona: { ...previous.persona, [field]: value },
    }))
  }

  function selectDefaultPlatform(platform: PublishingPlatform) {
    setWritingProfile(previous => ({ ...previous, defaultPlatforms: [platform] }))
  }

  async function saveWritingAssets() {
    setProfileSaving(true)
    try {
      const [profile] = await Promise.all([
        saveCreatorWritingProfile(writingProfile),
        saveGlobalMemory(globalMemory),
      ])
      setWritingProfile(profile)
      try {
        setAssetOverview(await fetchWritingAssetOverview())
      } catch {
        toast.warn("写作资产已保存，统计稍后刷新")
      }
      toast.success("作者人设、写作 DNA 与长期背景已保存")
    } catch (error) {
      toast.error(extractErrorMessage(error, "写作资产保存失败"))
    } finally {
      setProfileSaving(false)
    }
  }

  async function analyzePersona() {
    setPersonaAnalyzing(true)
    try {
      let publishedArticles: PersonaPublishedArticle[] = []
      if (wechatBound) {
        try {
          publishedArticles = await fetchWechatPublishedForPersona(getWechatHeaders())
        } catch {
          toast.warn("公众号已发布列表暂不可读取，将只分析工作台历史成稿")
        }
      }
      const result = await analyzeCreatorPersona({
        aiConfig: loadAIConfig(),
        accountInfo: {
          name: wechatAccount?.nickname || toutiaoAccount?.nickname || writingProfile.persona.accountName,
          description: toutiaoAccount?.description || writingProfile.persona.accountInfo,
          principal: wechatAccount?.principal || "",
        },
        publishedArticles,
      })
      setWritingProfile(previous => ({ ...previous, persona: result.persona }))
      setPersonaAnalysisSources(
        `本次分析使用 ${result.sources.publishedArticleCount} 篇公众号已发布记录和 ${result.sources.localArticleCount} 篇工作台历史成稿`,
      )
      toast.success("人设候选已生成，请检查并保存后启用")
    } catch (error) {
      toast.error(extractErrorMessage(error, "人设分析失败"))
    } finally {
      setPersonaAnalyzing(false)
    }
  }

  async function bindWechat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!appId.trim() || !appSecret.trim()) {
      setWechatError("请填写 AppID 和 AppSecret")
      return
    }
    setBindingWechat(true)
    setWechatError("")
    const credentials = { appId: appId.trim(), appSecret: appSecret.trim() }
    try {
      const account = await fetchWechatAccount({
        "X-Wx-AppId": credentials.appId,
        "X-Wx-AppSecret": credentials.appSecret,
      })
      saveWechatCredentials(credentials)
      setWechatAccount(account)
      setWechatBound(true)
      setAppId("")
      setAppSecret("")
      toast.success("微信公众号已连接")
    } catch (error) {
      setWechatError(extractErrorMessage(error, "公众号绑定失败"))
    } finally {
      setBindingWechat(false)
    }
  }

  async function bindToutiao(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    let value: string
    try {
      value = normalizePlatformCookieInput(cookies, "toutiao").cookiesJson
      setCookies(value)
    } catch (error) {
      setToutiaoError(error instanceof Error ? error.message : "登录信息格式不正确")
      return
    }
    setBindingToutiao(true)
    setToutiaoError("")
    try {
      const account = await fetchToutiaoAccount(value, true)
      saveToutiaoCookies(value)
      setToutiaoAccount(account)
      setToutiaoBound(true)
      setCookies("")
      toast.success("今日头条已连接")
    } catch (error) {
      setToutiaoError(extractErrorMessage(error, "今日头条绑定失败，请检查 Cookie 是否有效"))
    } finally {
      setBindingToutiao(false)
    }
  }

  function unbindWechat() {
    if (!confirm("确认解绑公众号？")) return
    clearWechatCredentials()
    setWechatAccount(null)
    setWechatBound(false)
    setWechatError("")
  }

  function unbindToutiao() {
    if (!confirm("确认解绑今日头条？")) return
    clearToutiaoCookies()
    setToutiaoAccount(null)
    setToutiaoBound(false)
    setToutiaoError("")
  }

  function bindXiaohongshu(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      const normalized = normalizePlatformCookieInput(xiaohongshuCookies, "xiaohongshu")
      saveXiaohongshuCookies(normalized.cookiesJson)
      setXiaohongshuBound(true)
      setXiaohongshuCookies("")
      setXiaohongshuError("")
      toast.success(`已保存 ${normalized.count} 项小红书 Cookie`)
    } catch (error) {
      setXiaohongshuError(error instanceof Error ? error.message : "登录信息格式不正确")
    }
  }

  function unbindXiaohongshu() {
    if (!confirm("确认解绑小红书？")) return
    clearXiaohongshuCookies()
    setXiaohongshuBound(false)
    setXiaohongshuError("")
  }

  async function bindWechatAnalytics(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user) return
    let value: string
    try {
      value = normalizePlatformCookieInput(wechatAnalyticsCookies, "wechat").cookiesJson
      setWechatAnalyticsCookies(value)
    } catch (error) {
      setWechatAnalyticsError(error instanceof Error ? error.message : "登录信息格式不正确")
      return
    }
    setBindingWechatAnalytics(true)
    setWechatAnalyticsError("")
    try {
      const session = await importWechatSessionCookies(value, { verify: true })
      setWechatSession(session)
      clearWechatAnalyticsCookies(user.id)
      setWechatAnalyticsBound(false)
      setWechatAnalyticsCookies("")
      toast.success("已加密托管到服务端并开启自动定时保活")
    } catch (error) {
      setWechatAnalyticsError(extractErrorMessage(error, "Cookie 已失效，建议直接点「微信扫码连接」"))
    } finally {
      setBindingWechatAnalytics(false)
    }
  }

  async function unbindWechatAnalytics() {
    if (!user || !confirm("确认断开微信后台托管会话？历史数据快照会保留。")) return
    try {
      const cleared = await deleteWechatSession()
      setWechatSession(cleared)
    } catch (error) {
      toast.error(extractErrorMessage(error, "断开托管会话失败"))
    }
    clearWechatAnalyticsCookies(user.id)
    setWechatAnalyticsBound(false)
    setWechatAnalyticsError("")
    toast.info("已断开微信后台会话")
  }

  const hasAnyWechatBackend = wechatSession.connected || wechatAnalyticsBound

  const activeTab = ["profile", "writing"].includes(searchParams.get("tab") || "") ? "writing" : "connections"
  const changeTab = (tab: "connections" | "writing") => {
    const next = new URLSearchParams(searchParams)
    if (tab === "writing") next.set("tab", "writing")
    else next.delete("tab")
    setSearchParams(next, { replace: true })
  }

  const wechatHeaderBadge = wechatBound
    ? (wechatAccount?.nickname || "已绑定公众号")
    : wechatSession.connected
      ? (wechatSession.accountName || "已托管会话")
      : wechatAnalyticsBound
        ? "本机会话"
        : "未连接"

  const connectedPlatformCount =
    Number(wechatBound || hasAnyWechatBackend) + Number(toutiaoBound) + Number(xiaohongshuBound)

  return (
    <WorkspaceLayout
      activePath="/account"
      breadcrumb="账号连接"
    >
      <main className="ap-root">
        <section className="ws-page ap-content">
          <div className="ap-heading">
            <div>
              <h1>账号与资产</h1>
            </div>
            <div className="ap-heading-action">
              {activeTab === "connections" ? (
                <Button
                  variant="brand"
                  type="button"
                  className="ap-check-btn"
                  onClick={() => void handleCheckConnections()}
                  disabled={checkingConnections || wechatLoading || toutiaoLoading}
                >
                  <RefreshCw size={14} className={checkingConnections || wechatLoading || toutiaoLoading ? "ap-spin" : ""} aria-hidden="true" />
                  检查连接
                </Button>
              ) : (
                <Button
                  variant="brand"
                  type="button"
                  className="ap-check-btn"
                  onClick={() => void saveWritingAssets()}
                  disabled={profileLoading || profileSaving}
                >
                  <Save size={14} aria-hidden="true" />
                  {profileSaving ? "保存中…" : "保存写作资产"}
                </Button>
              )}
            </div>
          </div>

          <div className="ap-tabs" role="tablist" aria-label="账号设置">
            <div className="ap-tabs-list">
              <Button variant="plain" type="button" role="tab" aria-selected={activeTab === "connections"} onClick={() => changeTab("connections")}>
                平台连接
              </Button>
              <Button variant="plain" type="button" role="tab" aria-selected={activeTab === "writing"} onClick={() => changeTab("writing")}>
                写作资产
              </Button>
            </div>
            {activeTab === "connections" && (
              <span className="ap-tabs-hint">已连接 {connectedPlatformCount} / 3</span>
            )}
          </div>

          {activeTab === "connections" ? (
            <div className="ap-conn-stack">
              {/* Card 0: 账号安全邮箱（支持 QQ 邮箱验证码绑定与找回密码） */}
              <section className="ap-conn-card" aria-labelledby="ap-card-email">
                <header className="ap-conn-card-head">
                  <h2 id="ap-card-email">账号安全邮箱</h2>
                  <span className={`ap-conn-pill ${user?.email ? "is-connected" : ""}`.trim()}>
                    {user?.email ? "已绑定" : "未绑定"}
                  </span>
                </header>
                <div className="ap-conn-list">
                  <div className="ap-conn-item">
                    <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--color-muted)" }}>
                      {user?.email
                        ? `当前已绑定邮箱：${user.email}（可用于邮箱登录与忘记密码重置）`
                        : "绑定你的 QQ 邮箱或常用邮箱后，支持直接用邮箱登录，以及忘记密码时通过验证码重置。"}
                    </p>
                    <form onSubmit={e => void handleBindAccountEmail(e)} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                      <Input
                        type="email"
                        placeholder={user?.email ? "输入新邮箱更换绑定" : "输入邮箱（如 123456@qq.com）"}
                        value={bindEmailInput}
                        onChange={e => setBindEmailInput(e.target.value)}
                        style={{ flex: "1 1 200px", maxWidth: 260 }}
                      />
                      {emailServiceEnabled && (
                        <>
                          <Input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            placeholder="6 位验证码"
                            value={bindEmailCode}
                            onChange={e => setBindEmailCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                            style={{ width: 130 }}
                          />
                          <Button
                            variant="secondary"
                            type="button"
                            disabled={sendingBindCode || bindEmailCooldown > 0 || !bindEmailInput.trim()}
                            onClick={() => void handleSendBindEmailCode()}
                          >
                            {sendingBindCode ? "发送中…" : bindEmailCooldown > 0 ? `${bindEmailCooldown}s` : "获取验证码"}
                          </Button>
                        </>
                      )}
                      <Button variant="brand" type="submit" disabled={bindingEmail || !bindEmailInput.trim()}>
                        {bindingEmail ? "保存中…" : user?.email ? "更换邮箱" : "绑定邮箱"}
                      </Button>
                    </form>
                  </div>
                </div>
              </section>

              {/* Card 1: 微信公众号 */}
              <section className="ap-conn-card" aria-labelledby="ap-card-wechat">
                <header className="ap-conn-card-head">
                  <h2 id="ap-card-wechat">微信公众号</h2>
                  <span className={`ap-conn-pill ${wechatBound || wechatSession.connected || wechatAnalyticsBound ? "is-connected" : ""}`.trim()}>
                    {wechatHeaderBadge}
                  </span>
                </header>

                <div className="ap-conn-list">
                  {/* Row 1: 发送到公众号草稿 */}
                  <div className="ap-conn-item">
                    <div className="ap-conn-row">
                      <div className="ap-conn-copy">
                        <h3>发送到公众号草稿</h3>
                        <p>
                          {wechatBound
                            ? (wechatLoading
                              ? "正在同步公众号账号信息…"
                              : `${wechatAccount?.nickname ?? "公众号账号"} · 已绑定公众号发布凭据${wechatAccount?.fans_count != null ? `（${formatNumber(wechatAccount.fans_count)} 位关注者）` : ""}。`)
                            : "日常发文只需要 AppID 与 AppSecret，用于推送文章到公众号草稿箱。"}
                        </p>
                        {wechatError && openDrawer !== "wechat-draft" && (
                          <p className="ap-conn-inline-error">{wechatError}</p>
                        )}
                      </div>
                      <div className="ap-conn-controls">
                        {wechatBound && <span className="ap-conn-pill is-connected">已连接</span>}
                        <Button
                          variant="secondary"
                          type="button"
                          className="ap-conn-trigger"
                          aria-expanded={openDrawer === "wechat-draft"}
                          onClick={() => toggleDrawer("wechat-draft")}
                        >
                          {openDrawer === "wechat-draft" ? "收起" : wechatBound ? "管理" : "配置连接"}
                        </Button>
                      </div>
                    </div>

                    {openDrawer === "wechat-draft" && (
                      <div className="ap-conn-drawer">
                        {wechatBound ? (
                          <div className="ap-drawer-connected">
                            <div className="ap-account-brief">
                              <AccountAvatar name={wechatAccount?.nickname ?? "公众号"} imageUrl={wechatAccount?.headimgurl ?? null} platform="wechat" />
                              <div>
                                <strong>{wechatLoading ? "正在同步账号…" : wechatAccount?.nickname ?? "公众号账号"}</strong>
                                <span>{wechatAccount?.principal ?? "已连接公众号"} · {formatNumber(wechatAccount?.fans_count ?? null)} 位关注者</span>
                              </div>
                            </div>
                            {wechatAccount?.fans_limited || wechatAccount?.limited ? (
                              <p className="ap-limited">当前账号接口权限有限，部分数据暂不可获取。</p>
                            ) : null}
                            {wechatError ? <p className="ap-error">{wechatError}</p> : null}
                            <div className="ap-actions">
                              <Button variant="secondary" type="button" onClick={() => void refreshWechat()} disabled={wechatLoading}>
                                <RefreshCw size={14} className={wechatLoading ? "ap-spin" : ""} aria-hidden="true" />
                                刷新
                              </Button>
                              <Button variant="danger" type="button" onClick={unbindWechat}>
                                <Link2Off size={14} aria-hidden="true" />
                                解绑公众号
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <form className="ap-bind-form ap-bind-form--compact" onSubmit={bindWechat}>
                            <div className="ap-bind-grid">
                              <label>
                                <span>AppID</span>
                                <Input
                                  value={appId}
                                  onChange={event => { setAppId(event.target.value); setWechatError("") }}
                                  placeholder="填写公众号开发者 AppID"
                                  autoComplete="off"
                                />
                              </label>
                              <label>
                                <span>AppSecret</span>
                                <div className="ap-password">
                                  <Input
                                    type={showSecret ? "text" : "password"}
                                    value={appSecret}
                                    onChange={event => { setAppSecret(event.target.value); setWechatError("") }}
                                    placeholder="填写公众号开发者 AppSecret"
                                    autoComplete="new-password"
                                  />
                                  <Button
                                    variant="plain"
                                    type="button"
                                    onClick={() => setShowSecret(value => !value)}
                                    title={showSecret ? "隐藏 AppSecret" : "显示 AppSecret"}
                                    aria-label={showSecret ? "隐藏 AppSecret" : "显示 AppSecret"}
                                  >
                                    {showSecret ? <EyeOff size={15} /> : <Eye size={15} />}
                                  </Button>
                                </div>
                              </label>
                            </div>
                            {wechatError ? <p className="ap-error">{wechatError}</p> : null}
                            <div className="ap-actions">
                              <Button variant="brand" type="submit" disabled={bindingWechat}>
                                <Link2 size={14} aria-hidden="true" />
                                {bindingWechat ? "验证中…" : "连接草稿写入"}
                              </Button>
                              <a href="https://developers.weixin.qq.com/console/product/mp" target="_blank" rel="noreferrer">
                                获取凭据<ExternalLink size={13} aria-hidden="true" />
                              </a>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Row 2: 数据同步与后台操作 */}
                  <div className="ap-conn-item">
                    <div className="ap-conn-row">
                      <div className="ap-conn-copy">
                        <h3>数据同步与后台操作</h3>
                        <p>
                          {wechatSession.connected
                            ? `${wechatSession.accountName ? `${wechatSession.accountName} · ` : ""}服务端加密托管${wechatSession.keepAliveEnabled ? ` · 每 ${wechatSession.keepAliveIntervalHours} 小时自动续期` : ""}${wechatSession.lastKeepAliveAt ? ` · 上次续期 ${new Date(wechatSession.lastKeepAliveAt).toLocaleString("zh-CN")}` : ""}`
                            : wechatSession.status === "expired"
                              ? (wechatSession.lastError || "微信后台会话已过期，点击右侧重新扫码 2 秒恢复。")
                              : wechatAnalyticsBound
                                ? "当前仅存本机旧 Cookie，建议扫码升级为服务端加密托管与定时保活。"
                                : "站内微信扫码连接，服务端 AES-256-GCM 加密托管并定时保活续期。"}
                        </p>
                        {wechatAnalyticsError && openDrawer !== "wechat-analytics" && (
                          <p className="ap-conn-inline-error">{wechatAnalyticsError}</p>
                        )}
                      </div>
                      <div className="ap-conn-controls">
                        {wechatSession.connected && (
                          <span className="ap-conn-pill is-connected">已托管</span>
                        )}
                        {!wechatSession.connected && wechatSession.status === "expired" && (
                          <span className="ap-conn-pill is-warn">已过期</span>
                        )}
                        {!wechatSession.connected && wechatSession.status !== "expired" && wechatAnalyticsBound && (
                          <span className="ap-conn-pill">本机 Cookie</span>
                        )}
                        <Button
                          variant={wechatSession.connected ? "secondary" : "brand"}
                          type="button"
                          className="ap-conn-trigger"
                          aria-expanded={openDrawer === "wechat-analytics"}
                          onClick={() => {
                            const willOpen = openDrawer !== "wechat-analytics"
                            toggleDrawer("wechat-analytics")
                            if (willOpen && !wechatSession.connected && !qrSession && !qrLoading) {
                              void handleStartQrLogin()
                            }
                          }}
                        >
                          {openDrawer === "wechat-analytics"
                            ? "收起"
                            : wechatSession.connected
                              ? "管理托管"
                              : wechatSession.status === "expired"
                                ? "重新扫码"
                                : "微信扫码"}
                        </Button>
                      </div>
                    </div>

                    {openDrawer === "wechat-analytics" && (
                      <div className="ap-conn-drawer">
                        {qrSession || qrLoading ? (
                          <div className="ap-qr-panel">
                            <div className="ap-qr-frame">
                              {qrLoading ? (
                                <div className="ap-qr-loading">
                                  <Loader2 size={24} className="ap-spin" aria-hidden="true" />
                                  <span>正在获取二维码…</span>
                                </div>
                              ) : qrSession?.qrDataUrl ? (
                                <img
                                  src={qrSession.qrDataUrl}
                                  alt="微信公众平台登录二维码"
                                  className={`ap-qr-img${qrSession.status === "expired" ? " is-expired" : ""}`}
                                />
                              ) : (
                                <div className="ap-qr-loading">
                                  <QrCode size={28} aria-hidden="true" />
                                </div>
                              )}
                            </div>

                            <div className="ap-qr-info">
                              <div className="ap-qr-status-row">
                                {qrSession?.status === "scanned" ? (
                                  <span className="ap-conn-pill is-connected">已扫码 · 请在手机确认</span>
                                ) : qrSession?.status === "expired" || qrSession?.status === "error" ? (
                                  <span className="ap-conn-pill is-warn">二维码已失效</span>
                                ) : (
                                  <span className="ap-conn-pill">等待微信扫一扫</span>
                                )}
                              </div>
                              <p className="ap-qr-msg">
                                {qrLoading
                                  ? "正在连接微信公众平台获取登录二维码…"
                                  : qrSession?.message || "请打开手机微信扫一扫确认登录"}
                              </p>
                              <div className="ap-actions">
                                <Button
                                  variant="secondary"
                                  type="button"
                                  disabled={qrLoading}
                                  onClick={() => void handleStartQrLogin()}
                                >
                                  <RefreshCw size={14} className={qrLoading ? "ap-spin" : ""} aria-hidden="true" />
                                  刷新二维码
                                </Button>
                                <Button
                                  variant="secondary"
                                  type="button"
                                  className="ap-qr-cancel-btn"
                                  onClick={() => void handleCancelQrLogin()}
                                >
                                  取消
                                </Button>
                              </div>
                            </div>
                          </div>
                        ) : wechatSession.connected ? (
                          <div className="ap-drawer-connected">
                            <div className="ap-account-brief ap-account-brief--plain">
                              <ShieldCheck size={18} aria-hidden="true" />
                              <div>
                                <strong>{wechatSession.accountName || "微信后台会话已托管"}</strong>
                                <span>
                                  AES-256-GCM 服务端加密托管（{wechatSession.cookieCount} 项票据）
                                  {wechatSession.lastKeepAliveAt
                                    ? ` · 上次续期 ${new Date(wechatSession.lastKeepAliveAt).toLocaleString("zh-CN")}`
                                    : ""}
                                </span>
                              </div>
                            </div>

                            <div className="ap-keepalive-row">
                              <Checkbox
                                checked={wechatSession.keepAliveEnabled}
                                disabled={updatingKeepAlive}
                                onCheckedChange={checked => void handleUpdateKeepAlive({ keepAliveEnabled: Boolean(checked) })}
                              >
                                定时保活与自动写回续期
                              </Checkbox>
                              <SelectField
                                aria-label="自动保活频率"
                                className="ap-keepalive-select"
                                value={wechatSession.keepAliveIntervalHours}
                                disabled={updatingKeepAlive || !wechatSession.keepAliveEnabled}
                                onChange={e => void handleUpdateKeepAlive({ keepAliveIntervalHours: Number(e.target.value) })}
                              >
                                {WECHAT_KEEPALIVE_INTERVAL_OPTIONS.map(hours => (
                                  <option key={hours} value={hours}>每 {hours} 小时</option>
                                ))}
                              </SelectField>
                            </div>

                            {wechatAnalyticsError ? <p className="ap-error">{wechatAnalyticsError}</p> : null}

                            <div className="ap-actions">
                              <Button
                                variant="secondary"
                                type="button"
                                disabled={keepingAlive}
                                onClick={() => void handleKeepAliveNow()}
                              >
                                <RefreshCw size={14} className={keepingAlive ? "ap-spin" : ""} aria-hidden="true" />
                                {keepingAlive ? "续期检测中…" : "立即续期"}
                              </Button>
                              <Button
                                variant="secondary"
                                type="button"
                                disabled={qrLoading}
                                onClick={() => void handleStartQrLogin()}
                              >
                                <QrCode size={14} aria-hidden="true" />
                                重新扫码
                              </Button>
                              <Button variant="brand" type="button" onClick={() => navigate("/insights")}>
                                <BarChart3 size={14} aria-hidden="true" />
                                打开数据看板
                              </Button>
                              <Button variant="danger" type="button" onClick={() => void unbindWechatAnalytics()}>
                                <Link2Off size={14} aria-hidden="true" />
                                断开托管
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="ap-session-connect-stack">
                            {wechatSession.status === "expired" && (
                              <div className="ap-session-expired-alert" role="status">
                                <AlertCircle size={15} aria-hidden="true" />
                                <span>{wechatSession.lastError || "上次微信后台会话已过期，重新扫码即可恢复自动保活。"}</span>
                              </div>
                            )}

                            <div className="ap-actions">
                              <Button
                                variant="brand"
                                type="button"
                                disabled={qrLoading}
                                onClick={() => void handleStartQrLogin()}
                              >
                                <QrCode size={14} aria-hidden="true" />
                                微信扫码连接
                              </Button>
                              {wechatAnalyticsBound && (
                                <Button
                                  variant="secondary"
                                  type="button"
                                  disabled={bindingWechatAnalytics}
                                  onClick={() => void handleMigrateLocalCookieToServer()}
                                >
                                  <ShieldCheck size={14} aria-hidden="true" />
                                  {bindingWechatAnalytics ? "迁移校验中…" : "迁移本机旧 Cookie 到服务端托管"}
                                </Button>
                              )}
                            </div>

                            {wechatAnalyticsError ? <p className="ap-error">{wechatAnalyticsError}</p> : null}

                            <Collapse className="ap-cookie-fallback-collapse" label="高级：手动导入 Cookie JSON">
                              <form className="ap-bind-form" onSubmit={bindWechatAnalytics}>
                                <CookieImportField
                                  id="wechat-analytics-login"
                                  platform="wechat"
                                  value={wechatAnalyticsCookies}
                                  onChange={setWechatAnalyticsCookies}
                                  onInput={() => setWechatAnalyticsError("")}
                                />
                                <div className="ap-actions">
                                  <Button variant="secondary" type="submit" disabled={bindingWechatAnalytics}>
                                    <Link2 size={14} aria-hidden="true" />
                                    {bindingWechatAnalytics ? "验证并托管中…" : "验证并加密托管"}
                                  </Button>
                                  <a href="https://mp.weixin.qq.com" target="_blank" rel="noreferrer">
                                    打开微信后台<ExternalLink size={13} aria-hidden="true" />
                                  </a>
                                </div>
                              </form>
                            </Collapse>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* Card 2: 其他发布平台 */}
              <section className="ap-conn-card" aria-labelledby="ap-card-other-platforms">
                <header className="ap-conn-card-head">
                  <h2 id="ap-card-other-platforms">其他发布平台</h2>
                </header>

                <div className="ap-conn-list">
                  {/* Row 1: 今日头条 */}
                  <div className="ap-conn-item">
                    <div className="ap-conn-row">
                      <div className="ap-conn-copy">
                        <h3>今日头条</h3>
                        <p>
                          {toutiaoBound
                            ? (toutiaoLoading
                              ? "正在同步头条账号信息…"
                              : `${toutiaoAccount?.nickname ?? "今日头条账号"} · ${formatNumber(toutiaoAccount?.followers_count ?? null)} 粉丝 · ${formatNumber(toutiaoAccount?.total_reads ?? null)} 总阅读（播放）`)
                            : "用于读取账号数据与发文。"}
                        </p>
                        {toutiaoError && openDrawer !== "toutiao" && (
                          <p className="ap-conn-inline-error">{toutiaoError}</p>
                        )}
                      </div>
                      <div className="ap-conn-controls">
                        {toutiaoBound && <span className="ap-conn-pill is-connected">已连接</span>}
                        <Button
                          variant="secondary"
                          type="button"
                          className="ap-conn-trigger"
                          aria-expanded={openDrawer === "toutiao"}
                          onClick={() => toggleDrawer("toutiao")}
                        >
                          {openDrawer === "toutiao" ? "收起" : toutiaoBound ? "管理连接" : "连接今日头条"}
                        </Button>
                      </div>
                    </div>

                    {openDrawer === "toutiao" && (
                      <div className="ap-conn-drawer">
                        <PlatformAuthPanel
                          platform="toutiao"
                          platformLabel="今日头条"
                          onConnected={() => {
                            setToutiaoBound(true)
                            void refreshToutiao(true)
                          }}
                        />
                        {toutiaoBound ? (
                          <div className="ap-drawer-connected">
                            <div className="ap-account-brief">
                              <AccountAvatar name={toutiaoAccount?.nickname ?? "头条号"} imageUrl={toutiaoAccount?.avatar_url ?? null} platform="toutiao" />
                              <div>
                                <strong>{toutiaoLoading ? "正在同步账号…" : toutiaoAccount?.nickname ?? "今日头条账号"}</strong>
                                <span>{formatNumber(toutiaoAccount?.followers_count ?? null)} 粉丝 · {formatNumber(toutiaoAccount?.total_reads ?? null)} 总阅读（播放）</span>
                              </div>
                            </div>
                            {toutiaoAccount?.data_note ? <p className="ap-limited">{toutiaoAccount.data_note}</p> : null}
                            {toutiaoAccount?.cached ? <p className="ap-limited">当前展示缓存数据，可手动刷新。</p> : null}
                            {toutiaoError ? <p className="ap-error">{toutiaoError}</p> : null}
                            <div className="ap-actions">
                              <Button variant="secondary" type="button" onClick={() => void refreshToutiao(true)} disabled={toutiaoLoading}>
                                <RefreshCw size={14} className={toutiaoLoading ? "ap-spin" : ""} aria-hidden="true" />
                                刷新
                              </Button>
                              <a className="ap-icon-btn" href="https://mp.toutiao.com/profile_v4/index" target="_blank" rel="noreferrer" title="打开头条创作中心">
                                <ExternalLink size={15} aria-hidden="true" />
                              </a>
                              <Button variant="danger" type="button" onClick={unbindToutiao}>
                                <Link2Off size={14} aria-hidden="true" />
                                解绑今日头条
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <form className="ap-bind-form ap-bind-form--horizontal" onSubmit={bindToutiao}>
                            <CookieImportField
                              id="toutiao-login"
                              platform="toutiao"
                              value={cookies}
                              onChange={setCookies}
                              onInput={() => setToutiaoError("")}
                            />
                            <div className="ap-bind-side">
                              <p>无需安装 Cookie 插件。登录头条后复制一个网络请求，即可提取登录信息。</p>
                              {toutiaoError ? <p className="ap-error">{toutiaoError}</p> : null}
                              <Button variant="brand" type="submit" disabled={bindingToutiao}>
                                <Newspaper size={14} aria-hidden="true" />
                                {bindingToutiao ? "验证中…" : "连接今日头条"}
                              </Button>
                              <a href="https://mp.toutiao.com/profile_v4/index" target="_blank" rel="noreferrer">
                                打开创作中心<ExternalLink size={13} aria-hidden="true" />
                              </a>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Row 2: 小红书 */}
                  <div className="ap-conn-item">
                    <div className="ap-conn-row">
                      <div className="ap-conn-copy">
                        <h3>小红书</h3>
                        <p>
                          {xiaohongshuBound
                            ? "发布会话已就绪，遇到验证码或登录失效时可重新导入 Cookie。"
                            : "用于图文或长文创作。"}
                        </p>
                        {xiaohongshuError && openDrawer !== "xiaohongshu" && (
                          <p className="ap-conn-inline-error">{xiaohongshuError}</p>
                        )}
                      </div>
                      <div className="ap-conn-controls">
                        {xiaohongshuBound && <span className="ap-conn-pill is-connected">已连接</span>}
                        <Button
                          variant="secondary"
                          type="button"
                          className="ap-conn-trigger"
                          aria-expanded={openDrawer === "xiaohongshu"}
                          onClick={() => toggleDrawer("xiaohongshu")}
                        >
                          {openDrawer === "xiaohongshu" ? "收起" : xiaohongshuBound ? "管理连接" : "连接小红书"}
                        </Button>
                      </div>
                    </div>

                    {openDrawer === "xiaohongshu" && (
                      <div className="ap-conn-drawer">
                        <PlatformAuthPanel
                          platform="xiaohongshu"
                          platformLabel="小红书"
                          onConnected={() => {
                            setXiaohongshuBound(true)
                          }}
                        />
                        {xiaohongshuBound ? (
                          <div className="ap-drawer-connected">
                            <div className="ap-account-brief ap-account-brief--plain">
                              <ShieldCheck size={18} aria-hidden="true" />
                              <div>
                                <strong>发布会话已就绪</strong>
                                <span>遇到验证码或登录失效时，需要重新导出 Cookie</span>
                              </div>
                            </div>
                            <div className="ap-actions">
                              <Button variant="brand" type="button" onClick={() => navigate("/")}>
                                选择文章发布
                              </Button>
                              <a className="ap-icon-btn" href="https://creator.xiaohongshu.com" target="_blank" rel="noreferrer" title="打开小红书创作服务平台">
                                <ExternalLink size={15} aria-hidden="true" />
                              </a>
                              <Button variant="danger" type="button" onClick={unbindXiaohongshu}>
                                <Link2Off size={14} aria-hidden="true" />
                                解绑小红书
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <form className="ap-bind-form ap-bind-form--horizontal" onSubmit={bindXiaohongshu}>
                            <CookieImportField
                              id="xiaohongshu-login"
                              platform="xiaohongshu"
                              value={xiaohongshuCookies}
                              onChange={setXiaohongshuCookies}
                              onInput={() => setXiaohongshuError("")}
                            />
                            <div className="ap-bind-side">
                              <p>无需安装 Cookie 插件。登录创作服务平台后复制一个网络请求即可。</p>
                              {xiaohongshuError ? <p className="ap-error">{xiaohongshuError}</p> : null}
                              <Button variant="brand" type="submit">
                                <BookOpen size={14} aria-hidden="true" />
                                连接小红书
                              </Button>
                              <a href="https://creator.xiaohongshu.com" target="_blank" rel="noreferrer">
                                打开创作服务平台<ExternalLink size={13} aria-hidden="true" />
                              </a>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* Card 3: MCP 外部接入（Cursor / Claude / Antigravity） */}
              <section className="ap-conn-card" aria-labelledby="ap-card-mcp">
                <header className="ap-conn-card-head">
                  <h2 id="ap-card-mcp">外部 AI 工具接入（MCP Server）</h2>
                </header>

                <div className="ap-conn-list">
                  <div className="ap-conn-item">
                    <div className="ap-conn-row">
                      <div className="ap-conn-copy">
                        <h3>Dashy MCP Server</h3>
                        <p>
                          复用安全白名单 Agent API，在 Cursor / Claude Desktop / Antigravity 里聊完一段思考后，一句话直接建稿、查模板、做刊物级排版。
                        </p>
                      </div>
                      <div className="ap-conn-controls">
                        <span className="ap-conn-pill is-connected">6 个工具就绪</span>
                        <Button
                          variant="secondary"
                          type="button"
                          className="ap-conn-trigger"
                          aria-expanded={openDrawer === "mcp"}
                          onClick={() => toggleDrawer("mcp")}
                        >
                          {openDrawer === "mcp" ? "收起配置" : "查看 MCP 配置"}
                        </Button>
                      </div>
                    </div>

                    {openDrawer === "mcp" && (
                      <div className="ap-conn-drawer ap-mcp-drawer">
                        <div className="ap-mcp-tools">
                          <span className="ap-mcp-chip"><Terminal size={12} /> dashy_status</span>
                          <span className="ap-mcp-chip">dashy_list_articles</span>
                          <span className="ap-mcp-chip">dashy_get_article</span>
                          <span className="ap-mcp-chip">dashy_save_article</span>
                          <span className="ap-mcp-chip">dashy_list_templates</span>
                          <span className="ap-mcp-chip">dashy_enhance_layout</span>
                        </div>
                        <pre className="ap-mcp-code"><code>{mcpConfigJson}</code></pre>
                        <div className="ap-actions">
                          <Button variant="brand" type="button" onClick={() => void copyMcpConfig()}>
                            {mcpCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                            {mcpCopied ? "已复制配置 JSON" : "一键复制 MCP 配置"}
                          </Button>
                          <span className="ap-mcp-note">服务端通过环境变量 `AGENT_API_KEY` 启用，默认隔离管理员接口。</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </div>
          ) : (
            <section className="ap-writing-profile" aria-label="写作资产">
              <div className="ap-writing-nav" role="tablist" aria-label="写作资产配置">
                {([
                  ["persona", "账号定位", <Brain size={15} />],
                  ["dna", "写作风格", <Sparkles size={15} />],
                  ["memory", "长期背景", <FileText size={15} />],
                  ["sources", "资产来源", <Database size={15} />],
                  ["decisions", "确认取舍", <CheckCircle2 size={15} />],
                ] as Array<[WritingSection, string, ReactNode]>).map(([id, label, icon]) => (
                  <Button variant="plain"
                    type="button"
                    role="tab"
                    key={id}
                    aria-selected={writingSection === id}
                    onClick={() => setWritingSection(id)}
                  >
                    <span className="ap-writing-nav-icon">{icon}</span>
                    <b>{label}</b>
                  </Button>
                ))}
              </div>

              {writingSection === "persona" && (
                <section className="ap-asset-section" aria-labelledby="ap-persona-title">
                  <div className="ap-asset-section-head ap-persona-head">
                    <h3 id="ap-persona-title">账号人设</h3>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                      <Button
                        variant="secondary"
                        type="button"
                        onClick={() => void handleSyncWechatHistoryAndLearn()}
                        disabled={syncingWechatHistory || personaAnalyzing}
                        title="一键拉取公众号已发布文章与草稿箱正文入库，并自动提炼你的写作风格"
                      >
                        {syncingWechatHistory ? <Loader2 className="ap-spin" size={14} /> : <Download size={14} />}
                        {syncingWechatHistory ? "同步公众号中…" : "一键拉取公众号文章学风格"}
                      </Button>
                      <Button
                        variant="secondary"
                        type="button"
                        onClick={() => historyFilesInputRef.current?.click()}
                        disabled={uploadingHistoryFiles || personaAnalyzing}
                        title="批量上传本地 .md / .txt 历史文章，让 AI 学习你的文风"
                      >
                        {uploadingHistoryFiles ? <Loader2 className="ap-spin" size={14} /> : <Upload size={14} />}
                        {uploadingHistoryFiles ? "导入中…" : "上传往期文章"}
                      </Button>
                      <Input
                        ref={historyFilesInputRef}
                        type="file"
                        accept=".md,.markdown,.txt,text/markdown,text/plain"
                        multiple
                        style={{ display: "none" }}
                        onChange={e => void handleUploadHistoryFiles(e.target.files)}
                      />
                      <Button variant="plain"
                        type="button"
                        className="ap-btn ap-btn--dark"
                        onClick={() => void analyzePersona()}
                        disabled={profileLoading || personaAnalyzing}
                      >
                        {personaAnalyzing ? <RefreshCw className="ap-spin" size={15} /> : <Brain size={15} />}
                        {personaAnalyzing ? "分析中…" : "分析历史文章"}
                      </Button>
                    </div>
                  </div>
                  <div className="ap-persona-status">
                    <label>
                      <Input
                        type="checkbox"
                        checked={writingProfile.persona.enabled}
                        onChange={event => updatePersona("enabled", event.target.checked)}
                      />
                      <span>生成文章时自动使用这份人设</span>
                    </label>
                    <small>
                      {personaAnalysisSources
                        || (writingProfile.persona.analyzedAt
                          ? `最近分析：${new Date(writingProfile.persona.analyzedAt).toLocaleString("zh-CN")}`
                          : "尚未分析，可先手动填写")}
                    </small>
                  </div>
                  <div className="ap-persona-grid">
                    <label className="ap-persona-wide">
                      <span>账号名称</span>
                      <Input
                        value={writingProfile.persona.accountName}
                        onChange={event => updatePersona("accountName", event.target.value)}
                        placeholder="作者或账号对外使用的名称"
                      />
                    </label>
                    <label className="ap-persona-wide">
                      <span>账号信息与定位</span>
                      <Textarea
                        value={writingProfile.persona.accountInfo}
                        onChange={event => updatePersona("accountInfo", event.target.value)}
                        rows={3}
                        placeholder="账号介绍、长期方向、公开身份"
                      />
                    </label>
                    <Collapse className="ap-persona-advanced" label={<>更多人设信息（可选）</>}>
                      <div className="ap-persona-grid ap-persona-grid--nested">
                        <label>
                          <span>人物经历</span>
                          <Textarea
                            value={writingProfile.persona.personalExperiences}
                            onChange={event => updatePersona("personalExperiences", event.target.value)}
                            rows={4}
                            placeholder="只写可以公开引用、已经确认的真实经历"
                          />
                        </label>
                        <label>
                          <span>历史发布文章</span>
                          <Textarea
                            value={writingProfile.persona.historicalArticles}
                            onChange={event => updatePersona("historicalArticles", event.target.value)}
                            rows={4}
                            placeholder="长期主题、常见内容类型和代表性文章"
                          />
                        </label>
                        <label>
                          <span>说话风格</span>
                          <Textarea
                            value={writingProfile.persona.speakingStyle}
                            onChange={event => updatePersona("speakingStyle", event.target.value)}
                            rows={3}
                            placeholder="作者平时如何表达、如何与读者交流"
                          />
                        </label>
                        <label>
                          <span>熟悉领域</span>
                          <Textarea
                            value={writingProfile.persona.expertise}
                            onChange={event => updatePersona("expertise", event.target.value)}
                            rows={3}
                            placeholder="专业领域、实践经验和能力边界"
                          />
                        </label>
                        <label>
                          <span>稳定观点与价值取向</span>
                          <Textarea
                            value={writingProfile.persona.values}
                            onChange={event => updatePersona("values", event.target.value)}
                            rows={3}
                            placeholder="长期坚持的判断原则，不写本篇临时观点"
                          />
                        </label>
                        <label>
                          <span>与读者的关系</span>
                          <Textarea
                            value={writingProfile.persona.audienceRelationship}
                            onChange={event => updatePersona("audienceRelationship", event.target.value)}
                            rows={3}
                            placeholder="例如同行、实践者、观察者或经验分享者"
                          />
                        </label>
                        <label className="ap-persona-wide">
                          <span>其他人设信息</span>
                          <Textarea
                            value={writingProfile.persona.otherNotes}
                            onChange={event => updatePersona("otherNotes", event.target.value)}
                            rows={3}
                            placeholder="称呼习惯、公开边界、需要长期保持一致的信息"
                          />
                        </label>
                      </div>
                    </Collapse>
                  </div>
                  {writingProfile.persona.sourceArticleTitles.length > 0 ? (
                    <Collapse className="ap-persona-sources" label={<>查看本次分析参考的 {writingProfile.persona.sourceArticleCount} 篇文章</>}>
                      <ul>
                        {writingProfile.persona.sourceArticleTitles.map(title => <li key={title}>{title}</li>)}
                      </ul>
                    </Collapse>
                  ) : null}
                </section>
              )}

              {writingSection === "dna" && (
                <section className="ap-asset-section" aria-labelledby="ap-dna-title">
                  <div className="ap-asset-section-head">
                    <h3 id="ap-dna-title">六层写作 DNA</h3>
                  </div>
                  <div className="ap-writing-context">
                    <label><span>主要读者</span><Input value={writingProfile.audience} onChange={event => updateProfile("audience", event.target.value)} placeholder="稳定的核心读者，不写本篇临时受众" /></label>
                    <fieldset className="ap-platform-defaults">
                      <legend>默认平台</legend>
                      <div>
                        {([["wechat", "公众号"], ["toutiao", "今日头条"], ["xiaohongshu", "小红书"]] as Array<[PublishingPlatform, string]>).map(([platform, label]) => (
                          <Button variant="plain" type="button" key={platform} aria-pressed={writingProfile.defaultPlatforms[0] === platform} onClick={() => selectDefaultPlatform(platform)}>{label}</Button>
                        ))}
                      </div>
                    </fieldset>
                  </div>
                  <div className="ap-dna-list">
                    <div className="ap-dna-row">
                      <div className="ap-dna-label"><b>L1</b><div><h4>词句与节奏</h4><p>用词、句长、断句与明确禁用项</p></div></div>
                      <div className="ap-dna-fields">
                        <label><span>常用语气</span><Input value={writingProfile.tone} onChange={event => updateProfile("tone", event.target.value)} placeholder="如：直接、克制，像熟悉业务的同事" /></label>
                        <label><span>句式与节奏</span><Textarea value={writingProfile.languageStyle} onChange={event => updateProfile("languageStyle", event.target.value)} rows={3} placeholder="如：短句占多数；结论后补解释；不用破折号和分号" /></label>
                        <label><span>禁用表达</span><Input value={writingProfile.bannedPhrases.join("、")} onChange={event => updateProfile("bannedPhrases", event.target.value.split(/[，,、]/).map(item => item.trim()).filter(Boolean))} placeholder="用顿号分隔" /></label>
                      </div>
                    </div>
                    {([
                      ["L2", "篇章结构", "文章怎样建立全貌、展开难点并收束", "preferredStructure", "如：问题切入 → 全貌 → 难点 → 判断 → 具体收束"],
                      ["L3", "切入视角", "面对同一题目时优先追问什么", "anglePreference", "如：从一个反常识问题或亲历困扰切入"],
                      ["L4", "素材选择", "倾向用什么材料证明、解释或唤起感受", "materialPreference", "如：优先一手经历、具体数据和可核对原文"],
                      ["L5", "观点与判断", "长期相信什么，以及判断的边界", "stance", "如：区分事实、推测和价值判断，不替读者下结论"],
                      ["L6", "图文与视觉", "图片、截图与排版分别承担什么职责", "visualStyle", "如：阅读型排版；图只用于解释结构或提供证据"],
                    ] as Array<[string, string, string, WritingProfileTextField, string]>).map(([code, title, description, field, placeholder]) => (
                      <div className="ap-dna-row" key={code}>
                        <div className="ap-dna-label"><b>{code}</b><div><h4>{title}</h4><p>{description}</p></div></div>
                        <label className="ap-dna-single"><span>{title}规则</span><Textarea value={writingProfile[field]} onChange={event => updateProfile(field, event.target.value)} rows={3} placeholder={placeholder} /></label>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {writingSection === "memory" && (
                <section className="ap-asset-section" aria-labelledby="ap-memory-title">
                  <div className="ap-asset-section-head">
                    <div><span>稳定事实</span><h3 id="ap-memory-title">长期背景记忆</h3></div>
                    <p className="ap-asset-count">{globalMemory.length} 字，生成时最多读取前 12000 字</p>
                  </div>
                  <Textarea
                    className="ap-memory-editor"
                    aria-label="长期背景记忆"
                    value={globalMemory}
                    onChange={event => setGlobalMemory(event.target.value)}
                    maxLength={100000}
                    rows={9}
                    placeholder={"## 账号定位\n- 长期关注的领域\n- 可公开引用的个人经历\n\n## 固定背景\n- 稳定业务事实与术语\n- 需要长期保持一致的信息"}
                  />
                  <p className="ap-asset-note">这里只保存身份、领域和稳定事实。文风规则放在六层 DNA，本篇资料放在文章素材。</p>
                </section>
              )}

              {writingSection === "sources" && (
                <section className="ap-asset-section" aria-labelledby="ap-sources-title">
                  <div className="ap-asset-section-head">
                    <div><span>生产资料</span><h3 id="ap-sources-title">素材、候选与表现证据</h3></div>
                    <p>历史表现用于提出假设，不直接改写文风规则。</p>
                  </div>
                  <div className="ap-asset-metrics ap-asset-metrics--compact" aria-label="写作资产统计">
                    <div><Zap size={17} /><strong>{assetOverview?.summary.promptCount ?? 0}</strong><span>提示词</span></div>
                    <div><Database size={17} /><strong>{assetOverview?.summary.materialArticleCount ?? 0}</strong><span>素材文章</span></div>
                    <div><GitBranch size={17} /><strong>{assetOverview?.summary.completedCandidateCount ?? 0}/{assetOverview?.summary.candidateCount ?? 0}</strong><span>完成候选</span></div>
                    <div><BarChart3 size={17} /><strong>{assetOverview?.summary.highPerformanceCount ?? 0}/{assetOverview?.summary.lowPerformanceCount ?? 0}</strong><span>高 / 低表现</span></div>
                  </div>
                  <div className="ap-asset-links">
                    <Button variant="plain" onClick={() => navigate("/prompts")}><span className="ap-asset-link-icon"><Zap size={17} /></span><span className="ap-asset-link-copy"><strong>提示词</strong><small>{assetOverview?.summary.promptCount ?? 0} 条，管理生成与审核指令</small></span><ExternalLink size={14} className="ap-asset-link-arrow" /></Button>
                    <Button variant="plain" onClick={() => navigate("/rag")}><span className="ap-asset-link-icon"><Database size={17} /></span><span className="ap-asset-link-copy"><strong>素材与往期文章</strong><small>{assetOverview?.summary.materialArticleCount ?? 0} 篇含素材，可按主题检索</small></span><ExternalLink size={14} className="ap-asset-link-arrow" /></Button>
                    <Button variant="plain" onClick={() => navigate("/")}><span className="ap-asset-link-icon"><GitBranch size={17} /></span><span className="ap-asset-link-copy"><strong>候选池</strong><small>{assetOverview?.summary.candidateCount ?? 0} 篇候选，在对应文章中选用</small></span><ExternalLink size={14} className="ap-asset-link-arrow" /></Button>
                    <Button variant="plain" onClick={() => navigate("/insights")}><span className="ap-asset-link-icon"><BarChart3 size={17} /></span><span className="ap-asset-link-copy"><strong>高低表现文章</strong><small>{assetOverview?.summary.highPerformanceCount ?? 0} 篇高表现，{assetOverview?.summary.lowPerformanceCount ?? 0} 篇低表现</small></span><ExternalLink size={14} className="ap-asset-link-arrow" /></Button>
                  </div>
                  <div className="ap-asset-section-head" style={{ marginTop: 20 }}>
                    <div>
                      <span>资产迁移与备份</span>
                      <h4>个人资产包导出 / 导入</h4>
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <Button
                        variant="secondary"
                        type="button"
                        disabled={exportingAssets}
                        onClick={() => void handleExportUserAssets()}
                      >
                        {exportingAssets ? <Loader2 size={14} className="ap-spin" /> : <Download size={14} />}
                        {exportingAssets ? "导出中…" : "导出全部资产"}
                      </Button>
                      <Button
                        variant="secondary"
                        type="button"
                        disabled={importingAssets}
                        onClick={() => assetImportInputRef.current?.click()}
                      >
                        {importingAssets ? <Loader2 size={14} className="ap-spin" /> : <Upload size={14} />}
                        {importingAssets ? "导入中…" : "导入资产包"}
                      </Button>
                      <Input
                        ref={assetImportInputRef}
                        type="file"
                        accept=".json,application/json"
                        style={{ display: "none" }}
                        onChange={e => void handleImportAssetFile(e.target.files?.[0] || null)}
                      />
                    </div>
                  </div>
                  <p className="ap-asset-note">
                    导出包含你的文章草稿、自定义排版样式、六层写作 DNA、长期记忆与雷达关注源（不含任何 API Key 或平台 Cookie）；导入默认跳过已有同名文章与样式，不会覆盖现有内容。
                  </p>
                </section>
              )}

              {writingSection === "decisions" && (
                <section className="ap-asset-section" aria-labelledby="ap-decisions-title">
                  <div className="ap-asset-section-head">
                    <div><span>人工确认</span><h3 id="ap-decisions-title">作者已确认的取舍</h3></div>
                    <p className="ap-asset-count">{assetOverview?.summary.confirmedChoiceCount ?? 0} 条</p>
                  </div>
                  <div className="ap-decision-list">
                    {assetOverview?.recentConfirmedChoices.length ? assetOverview.recentConfirmedChoices.map(item => (
                      <a key={`${item.articleId}-${item.updatedAt}`} href={`${articleEditorUrl(item.articleId)}?tab=analysis`}>
                        <span>{feedbackLayerLabel(item.layer)}</span>
                        <strong>{item.note || item.retainedExpressions[0] || "已确认保留表达"}</strong>
                        <small>{new Date(item.updatedAt).toLocaleDateString("zh-CN")} · 修改或新增 {item.changedParagraphs} 段</small>
                      </a>
                    )) : <div className="ap-decision-empty">还没有确认过写作取舍。文章手改后，可在审核页记录可复用选择。</div>}
                  </div>
                </section>
              )}
            </section>
          )}
        </section>
      </main>
    </WorkspaceLayout>
  )
}
