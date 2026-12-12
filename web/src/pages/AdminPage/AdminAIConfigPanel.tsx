import { useEffect, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import axios from "axios"
import {
  Check,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  Save,
  ShieldCheck,
  Trash2,
  User,
  XCircle,
} from "lucide-react"
import Button from "../../components/Button/Button"
import { Checkbox, Input, Select } from "../../components/FormControls/FormControls"
import { toast } from "../../components/Toast/Toast"
import { fetchServerStatus } from "../../store/useConfigStore"
import {
  buildLegacyBrowserImportPayload,
  inspectLegacyBrowserAiConfig,
  type LegacyBrowserAiSnapshot,
} from "../../utils/migrateLegacyBrowserAiConfig"
import {
  IMAGE_PROVIDER_CATALOG,
  type PlatformAIConfigUpdateInput,
  type PlatformAIConfigView,
  type PlatformArticleProvider,
  type PlatformImageProvider,
  type PlatformSearchProvider,
  type PlatformSecretKey,
} from "../../../shared/platformAiConfig"
import "./AdminAIConfigPanel.css"

type ConfigSection = "writing" | "image" | "rag" | "search" | "quota"
type TestableSection = Exclude<ConfigSection, "quota">
type PillTone = "ready" | "unconfigured" | "neutral"

interface ServiceMeta {
  id: ConfigSection
  title: string
  subtitle: string
  badgeLabel: string
  badgeTone: PillTone
}

const ARTICLE_PROVIDER_OPTIONS: Array<{ value: PlatformArticleProvider; label: string }> = [
  { value: "deepseek", label: "DeepSeek 官方" },
  { value: "zhipu", label: "智谱 GLM" },
  { value: "openai", label: "OpenAI 官方" },
  { value: "openai-compat", label: "OpenAI 兼容（Claude/中转/自定义）" },
  { value: "maas", label: "MaaS（内部）" },
]

const ARTICLE_PROVIDER_SHORT_LABELS: Record<PlatformArticleProvider, string> = {
  deepseek: "DeepSeek",
  zhipu: "智谱 GLM",
  openai: "OpenAI",
  "openai-compat": "OpenAI 兼容",
  maas: "MaaS",
}

const SEARCH_PROVIDER_OPTIONS: Array<{ value: PlatformSearchProvider; label: string }> = [
  { value: "zhipu", label: "智谱联网搜索（国内推荐，可复用智谱 Key）" },
  { value: "serper", label: "Serper（Google/Bing/Baidu）" },
  { value: "deepseek", label: "DeepSeek 联网搜索" },
  { value: "searxng", label: "SearXNG 自建实例" },
]

function isWritingConfigured(view: PlatformAIConfigView): boolean {
  switch (view.writing.articleProvider) {
    case "deepseek":
      return Boolean(view.secrets.deepseekApiKey?.configured)
    case "zhipu":
      return Boolean(view.secrets.zhipuApiKey?.configured)
    case "openai":
    case "openai-compat":
      return Boolean(view.secrets.articleApiKey?.configured)
    case "maas":
      return Boolean(view.secrets.maasApiKey?.configured)
  }
}

function countReadyImageProviders(view: PlatformAIConfigView): number {
  let count = 0
  if (view.secrets.dashscopeApiKey?.configured) count += 1
  if (view.secrets.doubaoApiKey?.configured) count += 1
  if (view.secrets.zhipuImageApiKey?.configured || view.secrets.zhipuApiKey?.configured) count += 1
  if (view.secrets.siliconflowApiKey?.configured) count += 1
  if (view.secrets.coverApiKey?.configured) count += 1
  if (view.secrets.openrouterApiKey?.configured) count += 1
  if (view.secrets.customImageApiKey?.configured && view.image.customImageBaseUrl.trim()) count += 1
  if (view.secrets.stabilityApiKey?.configured) count += 1
  return count
}

function isRagConfigured(view: PlatformAIConfigView): boolean {
  if (view.secrets.embeddingApiKey?.configured) return true
  if (view.rag.embeddingBaseUrl.includes("bigmodel.cn") && view.secrets.zhipuApiKey?.configured) return true
  return view.rag.allowLocalFallback
}

function isSearchConfigured(view: PlatformAIConfigView): boolean {
  switch (view.search.searchProvider) {
    case "zhipu":
      return Boolean(view.secrets.glmApiKey?.configured || view.secrets.zhipuApiKey?.configured)
    case "serper":
      return Boolean(view.secrets.searchApiKey?.configured)
    case "deepseek":
      return Boolean(view.secrets.deepseekApiKey?.configured)
    case "searxng":
      return Boolean(view.search.searxngUrl.trim())
  }
}

function buildServiceMetaList(view: PlatformAIConfigView): ServiceMeta[] {
  const writingReady = isWritingConfigured(view)
  const readyImageCount = countReadyImageProviders(view)
  const ragReady = isRagConfigured(view)
  const searchReady = isSearchConfigured(view)
  const trialEnabled = view.quota.trialEnabled

  return [
    {
      id: "writing",
      title: "文章生成",
      subtitle: "用于正文、改写、调研核查与精修的模型路由及凭据配置。",
      badgeLabel: writingReady ? ARTICLE_PROVIDER_SHORT_LABELS[view.writing.articleProvider] : "未配置",
      badgeTone: writingReady ? "ready" : "unconfigured",
    },
    {
      id: "image",
      title: "生图引擎池",
      subtitle: "统一管理封面生成器与正文自动配图的国内及海外生图引擎。",
      badgeLabel: readyImageCount > 0 ? `${readyImageCount} 个就绪` : "未配置",
      badgeTone: readyImageCount > 0 ? "ready" : "unconfigured",
    },
    {
      id: "rag",
      title: "向量知识库 RAG",
      subtitle: "配置远端 Embedding 向量接口（推荐智谱 embedding-3 或 SiliconFlow BAAI/bge-m3）。",
      badgeLabel: ragReady ? "已配置" : "未配置",
      badgeTone: ragReady ? "ready" : "unconfigured",
    },
    {
      id: "search",
      title: "联网与来源核查",
      subtitle: "默认优先使用国内直连的智谱联网搜索，并管理网页正文与公众号采集凭据。",
      badgeLabel: searchReady ? "已配置" : "未配置",
      badgeTone: searchReady ? "ready" : "unconfigured",
    },
    {
      id: "quota",
      title: "免费试用额度",
      subtitle: "注册即赠免费生成篇数，仅在文章成功生成时扣减；管理员账号不限额。",
      badgeLabel: trialEnabled
        ? (view.quota.defaultTrialArticles > 0 ? `${view.quota.defaultTrialArticles} 篇/人` : "已启用")
        : "已关闭",
      badgeTone: trialEnabled ? "ready" : "neutral",
    },
  ]
}

export default function AdminAIConfigPanel() {
  const navigate = useNavigate()
  const [section, setSection] = useState<ConfigSection>("writing")
  const [view, setView] = useState<PlatformAIConfigView | null>(null)
  const [secretInputs, setSecretInputs] = useState<Partial<Record<PlatformSecretKey, string>>>({})
  const [clearList, setClearList] = useState<PlatformSecretKey[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [importingLegacy, setImportingLegacy] = useState(false)
  const [legacyBrowser, setLegacyBrowser] = useState<LegacyBrowserAiSnapshot>(() => inspectLegacyBrowserAiConfig())
  const [testing, setTesting] = useState<string | null>(null)
  const [testFeedback, setTestFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({})

  async function loadConfig() {
    setLoading(true)
    try {
      const res = await axios.get<{ config: PlatformAIConfigView }>("/api/admin/ai-config")
      setView(res.data.config)
      setSecretInputs({})
      setClearList([])
      setLegacyBrowser(inspectLegacyBrowserAiConfig())
    } catch {
      toast.error("加载平台 AI 配置失败")
    } finally {
      setLoading(false)
    }
  }

  async function handleImportLegacyBrowser(onlyMissingSecrets: boolean) {
    if (!view || !legacyBrowser.hasSecrets) return
    setImportingLegacy(true)
    try {
      const { payload, importedSecrets } = buildLegacyBrowserImportPayload(
        legacyBrowser.raw,
        view,
        { onlyMissingSecrets },
      )
      if (!importedSecrets.length) {
        toast.info("本机浏览器中的密钥在服务端均已配置，无需重复补全；如需覆盖可点「覆盖导入」")
        return
      }
      const res = await axios.put<{ config: PlatformAIConfigView }>("/api/admin/ai-config", payload)
      setView(res.data.config)
      setSecretInputs({})
      setClearList([])
      void fetchServerStatus()
      toast.success(`已从本机浏览器导入 ${importedSecrets.length} 项历史 AI 密钥与模型配置，并加密托管至服务端`)
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "导入失败"
      toast.error(msg)
    } finally {
      setImportingLegacy(false)
    }
  }

  useEffect(() => {
    void loadConfig()
  }, [])

  function updateSecret(key: PlatformSecretKey, val: string) {
    setSecretInputs(prev => ({ ...prev, [key]: val }))
    if (val.trim()) {
      setClearList(prev => prev.filter(item => item !== key))
    }
  }

  function toggleClearSecret(key: PlatformSecretKey) {
    setClearList(prev => (prev.includes(key) ? prev.filter(item => item !== key) : [...prev, key]))
    setSecretInputs(prev => ({ ...prev, [key]: "" }))
  }

  async function handleSave() {
    if (!view) return
    setSaving(true)
    try {
      const payload: PlatformAIConfigUpdateInput = {
        writing: view.writing,
        image: view.image,
        rag: view.rag,
        search: view.search,
        quota: view.quota,
        secrets: secretInputs,
        clearSecrets: clearList,
      }
      const res = await axios.put<{ config: PlatformAIConfigView }>("/api/admin/ai-config", payload)
      setView(res.data.config)
      setSecretInputs({})
      setClearList([])
      void fetchServerStatus()
      toast.success("平台 AI 配置已加密保存并即时生效")
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "保存失败"
      toast.error(msg)
    } finally {
      setSaving(false)
    }
  }

  async function handleTest(domain: TestableSection) {
    setTesting(domain)
    try {
      const res = await axios.post<{ ok: boolean; msg: string }>("/api/admin/ai-config/test", { domain })
      setTestFeedback(prev => ({ ...prev, [domain]: res.data }))
      if (res.data.ok) toast.success(res.data.msg)
      else toast.error(res.data.msg)
    } catch {
      setTestFeedback(prev => ({ ...prev, [domain]: { ok: false, msg: "测试请求异常" } }))
    } finally {
      setTesting(null)
    }
  }

  function renderSecretField(key: PlatformSecretKey, label: string, placeholder: string, hint?: string) {
    if (!view) return null
    const status = view.secrets[key]
    const markedClear = clearList.includes(key)
    const badgeStateClass = markedClear ? "is-clearing" : status?.configured ? "is-set" : ""
    return (
      <div className="aic-field" key={key}>
        <div className="aic-field-label-row">
          <label htmlFor={`secret-${key}`} title={label}>{label}</label>
          <span className={`aic-secret-badge ${badgeStateClass}`.trim()}>
            <KeyRound size={11} aria-hidden="true" />
            {markedClear ? "保存后将清除" : status?.configured ? `已保存 (${status.masked})` : "未配置"}
          </span>
        </div>
        <div className="aic-secret-input-row">
          <Input
            id={`secret-${key}`}
            type="password"
            autoComplete="new-password"
            value={secretInputs[key] || ""}
            onChange={e => updateSecret(key, e.target.value)}
            placeholder={status?.configured ? "留空保持原密钥不变，输入新值可覆盖" : placeholder}
          />
          {status?.configured && (
            <Button
              variant="plain"
              type="button"
              className={`aic-clear-btn ${markedClear ? "is-active" : ""}`}
              onClick={() => toggleClearSecret(key)}
              title={markedClear ? "撤销清除" : "清除该密钥"}
              aria-label={markedClear ? `撤销清除 ${label}` : `清除 ${label}`}
            >
              <Trash2 size={14} aria-hidden="true" />
            </Button>
          )}
        </div>
        {hint && <small className="aic-field-hint">{hint}</small>}
      </div>
    )
  }

  if (loading || !view) {
    return <div className="aic-loading">正在加载平台 AI 配置...</div>
  }

  const services = buildServiceMetaList(view)
  const activeService = services.find(item => item.id === section) ?? services[0]
  const activeTestableSection: TestableSection | null = section === "quota" ? null : section
  const activeFeedback = activeTestableSection ? testFeedback[activeTestableSection] : undefined

  const coverOptions = IMAGE_PROVIDER_CATALOG.filter(p => p.supportsCover).map(p => ({
    value: p.id,
    label: `${p.name}（${p.vendor}${p.domestic ? " · 国内" : ""}）`,
  }))
  const inlineOptions = [
    { value: "__follow__", label: "跟随封面默认生图引擎" },
    ...IMAGE_PROVIDER_CATALOG.filter(p => p.supportsInline).map(p => ({
      value: p.id,
      label: `${p.name}（${p.vendor}${p.domestic ? " · 国内" : ""}）`,
    })),
  ]

  const isMaas = view.writing.articleProvider === "maas"

  return (
    <div className="aic-root">
      {legacyBrowser.hasSecrets && (
        <div className="aic-legacy-card">
          <div className="aic-legacy-copy">
            <strong>检测到本机浏览器存有 {legacyBrowser.secretKeys.length} 项历史 AI 密钥</strong>
            <span>
              包含：{legacyBrowser.secretLabels.slice(0, 6).join("、")}
              {legacyBrowser.secretLabels.length > 6 ? ` 等 ${legacyBrowser.secretLabels.length} 项` : ""}。可直接复用并同步到服务端，无需手动重填。
            </span>
          </div>
          <div className="aic-legacy-actions">
            <Button
              variant="brand"
              type="button"
              onClick={() => void handleImportLegacyBrowser(true)}
              disabled={importingLegacy || saving}
            >
              {importingLegacy ? <Loader2 size={14} className="aic-spin" /> : <Download size={14} />}
              一键补全未配置项
            </Button>
            <Button
              variant="secondary"
              type="button"
              onClick={() => void handleImportLegacyBrowser(false)}
              disabled={importingLegacy || saving}
            >
              全量覆盖导入
            </Button>
          </div>
        </div>
      )}

      <div className="aic-layout">
        <aside className="aic-sidebar" aria-label="创作服务目录">
          <div className="aic-sidebar-head">
            <h2>服务设置</h2>
          </div>

          <div className="aic-nav" role="tablist" aria-label="AI 平台配置分区" aria-orientation="vertical">
            {services.map(item => (
              <Button
                key={item.id}
                id={`aic-tab-${item.id}`}
                variant="plain"
                type="button"
                role="tab"
                aria-selected={section === item.id}
                aria-controls={`aic-panel-${item.id}`}
                className={`aic-nav-item ${section === item.id ? "is-active" : ""}`}
                onClick={() => setSection(item.id)}
              >
                <span className="aic-nav-label">{item.title}</span>
                <span className={`aic-pill aic-pill--${item.badgeTone}`}>{item.badgeLabel}</span>
              </Button>
            ))}
          </div>

          <div className="aic-sidebar-note">
            <ShieldCheck size={13} aria-hidden="true" />
            <span>凭据 AES-256-GCM 服务端加密托管，普通用户免配即用</span>
          </div>
        </aside>

        <section
          className="aic-detail"
          role="tabpanel"
          id={`aic-panel-${section}`}
          aria-labelledby={`aic-tab-${section}`}
        >
          <header className="aic-detail-head">
            <h3>{activeService.title}</h3>
            <span className={`aic-pill aic-pill--${activeService.badgeTone}`}>
              {activeService.badgeLabel}
            </span>
          </header>

          <p className="aic-detail-subtitle">{activeService.subtitle}</p>

          <div className="aic-detail-body">
            {section === "writing" && (
              <div className="aic-section">
                <div className="aic-stack">
                  <div className="aic-field">
                    <label>服务商</label>
                    <Select
                      label="主力文章服务商"
                      value={view.writing.articleProvider}
                      onValueChange={val => setView({ ...view, writing: { ...view.writing, articleProvider: val as PlatformArticleProvider } })}
                      options={ARTICLE_PROVIDER_OPTIONS}
                    />
                  </div>
                  <div className="aic-field">
                    <label htmlFor="aic-article-model">主力写作模型</label>
                    <Input
                      id="aic-article-model"
                      value={view.writing.articleModel}
                      onChange={e => setView({ ...view, writing: { ...view.writing, articleModel: e.target.value } })}
                      placeholder="deepseek-chat / claude-sonnet / gpt-4o"
                    />
                    <small className="aic-field-hint">负责提纲策划与正文生成</small>
                  </div>
                  <div className="aic-field">
                    <label htmlFor="aic-article-base-url">API Base URL</label>
                    <Input
                      id="aic-article-base-url"
                      value={view.writing.articleBaseUrl}
                      onChange={e => setView({ ...view, writing: { ...view.writing, articleBaseUrl: e.target.value } })}
                      placeholder="https://api.deepseek.com/v1"
                    />
                  </div>
                  {isMaas && (
                    <div className="aic-field">
                      <label htmlFor="aic-maas-email">MaaS 用户邮箱</label>
                      <Input
                        id="aic-maas-email"
                        value={view.writing.maasUserEmail}
                        onChange={e => setView({ ...view, writing: { ...view.writing, maasUserEmail: e.target.value } })}
                        placeholder="name@example.com"
                      />
                    </div>
                  )}
                </div>

                <div className="aic-subsection aic-subsection--divided">
                  <h4 className="aic-subhead">分阶段模型路由（可选）</h4>
                  <div className="aic-grid">
                    <div className="aic-field">
                      <label htmlFor="aic-research-model">调研 / 分类 / 事实核查模型</label>
                      <Input
                        id="aic-research-model"
                        value={view.writing.researchModel}
                        onChange={e => setView({ ...view, writing: { ...view.writing, researchModel: e.target.value } })}
                        placeholder="留空则跟随主力模型，推荐轻量快模型降本"
                      />
                      <small className="aic-field-hint">可选，留空自动跟随主力模型</small>
                    </div>
                    <div className="aic-field">
                      <label htmlFor="aic-polish-model">独立审稿 / 说人话精修模型</label>
                      <Input
                        id="aic-polish-model"
                        value={view.writing.polishModel}
                        onChange={e => setView({ ...view, writing: { ...view.writing, polishModel: e.target.value } })}
                        placeholder="留空则跟随主力模型"
                      />
                      <small className="aic-field-hint">可选，留空自动跟随主力模型</small>
                    </div>
                  </div>
                </div>

                <div className="aic-subsection aic-subsection--divided">
                  <h4 className="aic-subhead">API 密钥凭据</h4>
                  <div className="aic-grid">
                    {renderSecretField("deepseekApiKey", "DeepSeek API Key", "sk-...")}
                    {renderSecretField("zhipuApiKey", "智谱公共 API Key", "id.secret", "文本、生图、搜索与向量可共用")}
                    {renderSecretField("articleApiKey", "OpenAI / 自定义兼容 API Key", "sk-...")}
                    {renderSecretField("maasApiKey", "MaaS API Key", "仅内部 MaaS 使用", "仅内部 MaaS 服务使用")}
                  </div>
                </div>
              </div>
            )}

            {section === "image" && (
              <div className="aic-section">
                <div className="aic-subsection">
                  <h4 className="aic-subhead">默认引擎路由</h4>
                  <div className="aic-grid">
                    <div className="aic-field">
                      <label>默认封面生图引擎</label>
                      <Select
                        label="默认封面生图引擎"
                        value={view.image.coverProvider}
                        onValueChange={val => setView({ ...view, image: { ...view.image, coverProvider: val as PlatformImageProvider } })}
                        options={coverOptions}
                      />
                    </div>
                    <div className="aic-field">
                      <label>默认正文配图引擎</label>
                      <Select
                        label="默认正文配图引擎"
                        value={view.image.inlineProvider || "__follow__"}
                        onValueChange={val => setView({
                          ...view,
                          image: { ...view.image, inlineProvider: val === "__follow__" ? "" : (val as PlatformImageProvider) },
                        })}
                        options={inlineOptions}
                      />
                    </div>
                  </div>
                </div>

                <div className="aic-subsection aic-subsection--divided">
                  <h4 className="aic-subhead">国内稳定生图模型（推荐优先配置）</h4>
                  <div className="aic-grid">
                    {renderSecretField("dashscopeApiKey", "阿里云百炼 DashScope Key", "sk-...", "通义万相 / Qwen-Image")}
                    <div className="aic-field">
                      <label htmlFor="aic-dashscope-model">通义万相默认模型</label>
                      <Input
                        id="aic-dashscope-model"
                        value={view.image.dashscopeModel}
                        onChange={e => setView({ ...view, image: { ...view.image, dashscopeModel: e.target.value } })}
                        placeholder="wanx2.1-t2i-turbo / wan2.6-t2i / qwen-image"
                      />
                    </div>
                    {renderSecretField("doubaoApiKey", "火山方舟 API Key", "ark api key", "豆包 Seedream 生图")}
                    <div className="aic-field">
                      <label htmlFor="aic-doubao-model">豆包 Seedream 模型 / 接入点 ID</label>
                      <Input
                        id="aic-doubao-model"
                        value={view.image.doubaoModel}
                        onChange={e => setView({ ...view, image: { ...view.image, doubaoModel: e.target.value } })}
                        placeholder="doubao-seedream-3-0-t2i-250415 或 ep-..."
                      />
                    </div>
                    {renderSecretField("zhipuImageApiKey", "智谱生图 Key", "留空复用公共 Key", "留空自动复用智谱公共 Key")}
                    <div className="aic-field">
                      <label htmlFor="aic-zhipu-image-model">智谱生图模型</label>
                      <Input
                        id="aic-zhipu-image-model"
                        value={view.image.zhipuImageModel}
                        onChange={e => setView({ ...view, image: { ...view.image, zhipuImageModel: e.target.value } })}
                        placeholder="glm-image / cogview-4-250304 / cogview-3-flash"
                      />
                    </div>
                    {renderSecretField("siliconflowApiKey", "SiliconFlow API Key", "sk-...", "FLUX.1 / Kolors / Z-Image / Qwen-Edit")}
                    <div className="aic-field">
                      <label htmlFor="aic-siliconflow-model">SiliconFlow 默认模型</label>
                      <Input
                        id="aic-siliconflow-model"
                        value={view.image.siliconflowModel}
                        onChange={e => setView({ ...view, image: { ...view.image, siliconflowModel: e.target.value } })}
                        placeholder="Kwai-Kolors/Kolors"
                      />
                    </div>
                  </div>
                </div>

                <div className="aic-subsection aic-subsection--divided">
                  <h4 className="aic-subhead">海外模型与自定义兼容生图</h4>
                  <div className="aic-grid">
                    {renderSecretField("coverApiKey", "OpenAI 生图 Key", "sk-...", "GPT Image / DALL-E 3")}
                    <div className="aic-field">
                      <label htmlFor="aic-openai-image-model">OpenAI Image 模型</label>
                      <Input
                        id="aic-openai-image-model"
                        value={view.image.openaiImageModel}
                        onChange={e => setView({ ...view, image: { ...view.image, openaiImageModel: e.target.value } })}
                        placeholder="gpt-image-1 / gpt-image-2"
                      />
                    </div>
                    {renderSecretField("openrouterApiKey", "OpenRouter API Key", "sk-or-...")}
                    <div className="aic-field">
                      <label htmlFor="aic-openrouter-image-model">OpenRouter 生图模型</label>
                      <Input
                        id="aic-openrouter-image-model"
                        value={view.image.openrouterImageModel}
                        onChange={e => setView({ ...view, image: { ...view.image, openrouterImageModel: e.target.value } })}
                        placeholder="openai/gpt-image-2"
                      />
                    </div>
                    <div className="aic-field">
                      <label htmlFor="aic-custom-image-url">自定义兼容生图 Base URL</label>
                      <Input
                        id="aic-custom-image-url"
                        value={view.image.customImageBaseUrl}
                        onChange={e => setView({ ...view, image: { ...view.image, customImageBaseUrl: e.target.value } })}
                        placeholder="https://your-gateway.example/v1"
                      />
                    </div>
                    <div className="aic-field">
                      <label htmlFor="aic-custom-image-model">自定义兼容生图模型名</label>
                      <Input
                        id="aic-custom-image-model"
                        value={view.image.customImageModel}
                        onChange={e => setView({ ...view, image: { ...view.image, customImageModel: e.target.value } })}
                        placeholder="flux-pro / gpt-image-1"
                      />
                    </div>
                    {renderSecretField("customImageApiKey", "自定义兼容生图 API Key", "sk-...")}
                    {renderSecretField("stabilityApiKey", "Stability AI Key", "sk-...")}
                  </div>
                </div>
              </div>
            )}

            {section === "rag" && (
              <div className="aic-section">
                <div className="aic-stack">
                  <div className="aic-field">
                    <label htmlFor="aic-embedding-url">Embedding Base URL</label>
                    <Input
                      id="aic-embedding-url"
                      value={view.rag.embeddingBaseUrl}
                      onChange={e => setView({ ...view, rag: { ...view.rag, embeddingBaseUrl: e.target.value } })}
                      placeholder="https://open.bigmodel.cn/api/paas/v4"
                    />
                  </div>
                  <div className="aic-field">
                    <label htmlFor="aic-embedding-model">Embedding 模型</label>
                    <Input
                      id="aic-embedding-model"
                      value={view.rag.embeddingModel}
                      onChange={e => setView({ ...view, rag: { ...view.rag, embeddingModel: e.target.value } })}
                      placeholder="embedding-3 / BAAI/bge-m3"
                    />
                  </div>
                  {renderSecretField("embeddingApiKey", "Embedding API Key", "sk-...", "智谱地址留空可复用智谱公共 Key")}
                  <div className="aic-field">
                    <label htmlFor="aic-embedding-dim">输出维度（可选）</label>
                    <Input
                      id="aic-embedding-dim"
                      value={view.rag.embeddingDimensions}
                      onChange={e => setView({ ...view, rag: { ...view.rag, embeddingDimensions: e.target.value } })}
                      placeholder="如 1024，留空使用默认维度"
                    />
                  </div>
                  <div className="aic-field aic-field--checkbox">
                    <Checkbox
                      checked={view.rag.allowLocalFallback}
                      onCheckedChange={checked => setView({ ...view, rag: { ...view.rag, allowLocalFallback: checked } })}
                    >
                      允许在无远端 Key 时回退本地 HuggingFace 模型（国内服务器建议关闭）
                    </Checkbox>
                  </div>
                </div>
              </div>
            )}

            {section === "search" && (
              <div className="aic-section">
                <div className="aic-subsection">
                  <h4 className="aic-subhead">搜索引擎路由与凭据</h4>
                  <div className="aic-grid">
                    <div className="aic-field">
                      <label>主搜索引擎</label>
                      <Select
                        label="主搜索引擎"
                        value={view.search.searchProvider}
                        onValueChange={val => setView({ ...view, search: { ...view.search, searchProvider: val as PlatformSearchProvider } })}
                        options={SEARCH_PROVIDER_OPTIONS}
                      />
                    </div>
                    <div className="aic-field">
                      <label htmlFor="aic-searxng-url">SearXNG 实例地址（可选）</label>
                      <Input
                        id="aic-searxng-url"
                        value={view.search.searxngUrl}
                        onChange={e => setView({ ...view, search: { ...view.search, searxngUrl: e.target.value } })}
                        placeholder="https://searx.example.com"
                      />
                    </div>
                    {renderSecretField("glmApiKey", "智谱搜索 Key", "留空复用公共 Key", "留空自动复用智谱公共 Key")}
                    {renderSecretField("searchApiKey", "Serper API Key", "serper key")}
                  </div>
                </div>

                <div className="aic-subsection aic-subsection--divided">
                  <h4 className="aic-subhead">网页正文与公众号采集凭据</h4>
                  <div className="aic-grid">
                    {renderSecretField("tikhubApiKey", "TikHub API Key", "tikhub key", "可选，用于公众号文章采集")}
                    {renderSecretField("dajialaApiKey", "极致了 API Key", "dajiala key", "可选，用于公众号文章采集")}
                    {renderSecretField("jinaApiKey", "Jina Reader API Key", "jina_...", "可选，增强网页正文提取")}
                  </div>
                </div>
              </div>
            )}

            {section === "quota" && (
              <div className="aic-section">
                <div className="aic-stack">
                  <div className="aic-field aic-field--checkbox">
                    <Checkbox
                      checked={view.quota.trialEnabled}
                      onCheckedChange={checked => setView({ ...view, quota: { ...view.quota, trialEnabled: checked } })}
                    >
                      开启新用户注册即赠免费额度
                    </Checkbox>
                  </div>
                  <div className="aic-field">
                    <label htmlFor="aic-default-trial">新用户默认赠送篇数</label>
                    <Input
                      id="aic-default-trial"
                      type="number"
                      min={0}
                      max={1000}
                      value={String(view.quota.defaultTrialArticles)}
                      onChange={e => setView({
                        ...view,
                        quota: { ...view.quota, defaultTrialArticles: Math.max(0, Number.parseInt(e.target.value || "0", 10) || 0) },
                      })}
                    />
                    <small className="aic-field-hint">新注册普通用户的初始可生成文章篇数</small>
                  </div>
                </div>
              </div>
            )}
          </div>

          {activeFeedback && (
            <div className={`aic-test-result ${activeFeedback.ok ? "is-ok" : "is-err"}`}>
              {activeFeedback.ok ? <CheckCircle2 size={14} aria-hidden="true" /> : <XCircle size={14} aria-hidden="true" />}
              <span>{activeFeedback.msg}</span>
            </div>
          )}

          <footer className="aic-detail-footer">
            <div className="aic-footer-actions">
              {activeTestableSection && (
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => void handleTest(activeTestableSection)}
                  disabled={testing === activeTestableSection}
                >
                  {testing === activeTestableSection
                    ? <Loader2 size={14} className="aic-spin" aria-hidden="true" />
                    : <Check size={14} aria-hidden="true" />}
                  测试连通
                </Button>
              )}
              <Button variant="brand" type="button" onClick={() => void handleSave()} disabled={saving}>
                {saving
                  ? <Loader2 size={14} className="aic-spin" aria-hidden="true" />
                  : <Save size={14} aria-hidden="true" />}
                {saving ? "保存中..." : "保存平台 AI 配置"}
              </Button>
            </div>
            <span className="aic-updated">
              {view.updatedAt ? `上次保存：${new Date(view.updatedAt).toLocaleString("zh-CN")}` : "当前使用初始默认 / 环境变量配置"}
            </span>
          </footer>
        </section>
      </div>

      <section className="aic-shortcuts" aria-labelledby="aic-shortcuts-title">
        <div className="aic-shortcuts-head">
          <h2 id="aic-shortcuts-title">需要时再配置</h2>
        </div>

        <div className="aic-shortcut-list">
          <div className="aic-shortcut-row">
            <div className="aic-shortcut-copy">
              <strong>平台发布账号</strong>
              <p>微信公众号、今日头条和小红书的连接信息在账号页管理。</p>
            </div>
            <Button variant="secondary" type="button" onClick={() => navigate("/account")}>
              <User size={14} aria-hidden="true" />
              管理账号
            </Button>
          </div>

          <div className="aic-shortcut-row">
            <div className="aic-shortcut-copy">
              <strong>调用与用量</strong>
              <p>按用途查看模型调用与 Token 消耗。</p>
            </div>
            <Link to="/token-usage" className="aic-shortcut-link">
              查看用量
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
