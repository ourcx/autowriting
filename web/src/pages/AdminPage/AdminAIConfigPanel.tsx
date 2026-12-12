import { useEffect, useState } from "react"
import axios from "axios"
import { CheckCircle2, Database, Download, Image, KeyRound, Loader2, PenTool, Save, Search, ShieldCheck, Sliders, Trash2, XCircle } from "lucide-react"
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

const ARTICLE_PROVIDER_OPTIONS: Array<{ value: PlatformArticleProvider; label: string }> = [
  { value: "deepseek", label: "DeepSeek 官方" },
  { value: "zhipu", label: "智谱 GLM" },
  { value: "openai", label: "OpenAI 官方" },
  { value: "openai-compat", label: "OpenAI 兼容（Claude/中转/自定义）" },
  { value: "maas", label: "MaaS（内部）" },
]

const SEARCH_PROVIDER_OPTIONS: Array<{ value: PlatformSearchProvider; label: string }> = [
  { value: "zhipu", label: "智谱联网搜索（国内推荐，可复用智谱 Key）" },
  { value: "serper", label: "Serper（Google/Bing/Baidu）" },
  { value: "deepseek", label: "DeepSeek 联网搜索" },
  { value: "searxng", label: "SearXNG 自建实例" },
]

export default function AdminAIConfigPanel() {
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

  async function handleTest(domain: "writing" | "image" | "rag" | "search") {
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
            {markedClear ? "保存后将清除" : status?.configured ? `已加密保存 (${status.masked})` : "未配置"}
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
      <div className="aic-banner">
        <ShieldCheck size={16} aria-hidden="true" />
        <span>
          所有 AI 凭据统一由管理员在服务端 AES-256-GCM 加密托管，永不明文下发前端；普通用户注册即用，无需配置 API Key。
        </span>
      </div>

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

      <div className="aic-panel">
        <div className="aic-tabs" role="tablist" aria-label="AI 平台配置分区">
          {[
            { id: "writing" as const, label: "1. 文章写作与分层模型", icon: PenTool },
            { id: "image" as const, label: "2. 统一生图引擎池", icon: Image },
            { id: "rag" as const, label: "3. 向量知识库 RAG", icon: Database },
            { id: "search" as const, label: "4. 联网搜索与采集", icon: Search },
            { id: "quota" as const, label: "5. 免费试用额度", icon: Sliders },
          ].map(tab => {
            const Icon = tab.icon
            return (
              <Button
                key={tab.id}
                id={`aic-tab-${tab.id}`}
                variant="plain"
                type="button"
                role="tab"
                aria-selected={section === tab.id}
                aria-controls={`aic-panel-${tab.id}`}
                className={`aic-tab ${section === tab.id ? "is-active" : ""}`}
                onClick={() => setSection(tab.id)}
              >
                <Icon size={14} aria-hidden="true" />
                {tab.label}
              </Button>
            )
          })}
        </div>

        <div
          className="aic-panel-body"
          role="tabpanel"
          id={`aic-panel-${section}`}
          aria-labelledby={`aic-tab-${section}`}
        >
          {section === "writing" && (
            <div className="aic-section">
              <div className="aic-section-head">
                <div>
                  <h3>文章生成与分阶段模型路由</h3>
                  <p>主力写作模型负责提纲与正文，可为“调研/核查”配更快更省的轻模型，为“说人话精修”配文笔更强的模型。</p>
                </div>
                <Button variant="secondary" type="button" onClick={() => void handleTest("writing")} disabled={testing === "writing"}>
                  {testing === "writing" ? <Loader2 size={14} className="aic-spin" /> : null}
                  测试写作连通
                </Button>
              </div>
              {testFeedback.writing && (
                <div className={`aic-test-result ${testFeedback.writing.ok ? "is-ok" : "is-err"}`}>
                  {testFeedback.writing.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                  <span>{testFeedback.writing.msg}</span>
                </div>
              )}

              <div className="aic-subsection">
                <h4 className="aic-subhead aic-subhead--first">模型路由</h4>
                <div className="aic-grid">
                  <div className="aic-field">
                    <label>主力文章服务商</label>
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
                  <div className={`aic-field ${isMaas ? "" : "aic-field--full"}`.trim()}>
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
              <div className="aic-section-head">
                <div>
                  <h3>统一生图引擎池（封面 + 正文 AI 配图共用）</h3>
                  <p>配置好的国内/海外生图模型会同时在封面生成器和文章自动配图中生效。</p>
                </div>
                <Button variant="secondary" type="button" onClick={() => void handleTest("image")} disabled={testing === "image"}>
                  {testing === "image" ? <Loader2 size={14} className="aic-spin" /> : null}
                  检查已就绪引擎
                </Button>
              </div>
              {testFeedback.image && (
                <div className={`aic-test-result ${testFeedback.image.ok ? "is-ok" : "is-err"}`}>
                  {testFeedback.image.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                  <span>{testFeedback.image.msg}</span>
                </div>
              )}

              <div className="aic-subsection">
                <h4 className="aic-subhead aic-subhead--first">默认引擎路由</h4>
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
              <div className="aic-section-head">
                <div>
                  <h3>向量知识库（RAG）配置</h3>
                  <p>
                    推荐配置国内直连的远端 Embedding（如智谱 <code>embedding-3</code> 或 SiliconFlow <code>BAAI/bge-m3</code>），避免服务器拉取 HuggingFace 失败。
                  </p>
                </div>
                <Button variant="secondary" type="button" onClick={() => void handleTest("rag")} disabled={testing === "rag"}>
                  {testing === "rag" ? <Loader2 size={14} className="aic-spin" /> : null}
                  测试向量连通
                </Button>
              </div>
              {testFeedback.rag && (
                <div className={`aic-test-result ${testFeedback.rag.ok ? "is-ok" : "is-err"}`}>
                  {testFeedback.rag.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                  <span>{testFeedback.rag.msg}</span>
                </div>
              )}

              <div className="aic-subsection">
                <h4 className="aic-subhead aic-subhead--first">Embedding 向量接口</h4>
                <div className="aic-grid">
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
                  <div className="aic-field aic-field--full aic-field--checkbox">
                    <Checkbox
                      checked={view.rag.allowLocalFallback}
                      onCheckedChange={checked => setView({ ...view, rag: { ...view.rag, allowLocalFallback: checked } })}
                    >
                      允许在无远端 Key 时回退本地 HuggingFace 模型（国内服务器建议关闭）
                    </Checkbox>
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === "search" && (
            <div className="aic-section">
              <div className="aic-section-head">
                <div>
                  <h3>联网搜索与公众号采集</h3>
                  <p>默认优先使用国内直连的智谱联网搜索；Serper 失效或 403 时请直接切换。</p>
                </div>
                <Button variant="secondary" type="button" onClick={() => void handleTest("search")} disabled={testing === "search"}>
                  {testing === "search" ? <Loader2 size={14} className="aic-spin" /> : null}
                  测试搜索连通
                </Button>
              </div>
              {testFeedback.search && (
                <div className={`aic-test-result ${testFeedback.search.ok ? "is-ok" : "is-err"}`}>
                  {testFeedback.search.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                  <span>{testFeedback.search.msg}</span>
                </div>
              )}

              <div className="aic-subsection">
                <h4 className="aic-subhead aic-subhead--first">搜索引擎路由与凭据</h4>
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
              <div className="aic-section-head">
                <div>
                  <h3>新用户免费试用额度策略</h3>
                  <p>注册即赠免费生成篇数，仅在文章成功生成完成时扣减，报错或中断不扣额度；管理员账号永远不限额。</p>
                </div>
              </div>

              <div className="aic-subsection">
                <div className="aic-grid">
                  <div className="aic-field aic-field--full aic-field--checkbox">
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
            </div>
          )}
        </div>

        <div className="aic-footer">
          <span className="aic-updated">
            {view.updatedAt ? `上次保存：${new Date(view.updatedAt).toLocaleString("zh-CN")}` : "当前使用初始默认/环境变量配置"}
          </span>
          <Button variant="brand" type="button" onClick={() => void handleSave()} disabled={saving}>
            {saving ? <Loader2 size={15} className="aic-spin" /> : <Save size={15} />}
            {saving ? "保存中..." : "保存平台 AI 配置"}
          </Button>
        </div>
      </div>
    </div>
  )
}
