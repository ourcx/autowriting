import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import MarkdownIt from "markdown-it"
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  ListTree,
  Loader2,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Wand2,
} from "lucide-react"
import Button from "../../components/Button/Button"
import { Input, Textarea } from "../../components/FormControls/FormControls"
import { loadAIConfig } from "../../utils/aiConfig"
import {
  extractErrorMessage,
  fetchArticle,
  fetchMaterialUrl,
  generateArticleOutline,
  refineArticleMaterials,
  saveArticle,
} from "../../utils/apiHelpers"
import {
  ArticleData,
  createEmptyArticleData,
  getLocalArticleStorageKey,
  loadLocalArticleData,
  normalizeArticleData,
} from "../../utils/articleData"
import { sanitizeHtml } from "../../utils/sanitizeHtml"
import { bucketCharLength, trackEvent } from "../../utils/analytics"
import { showConfirm, toast } from "../../components/Toast/Toast"
import "./MobileEditorPage.css"

type MobileEditorTab = "task" | "article" | "preview"
type EditorPlatform = "wechat" | "toutiao"

const markdown = new MarkdownIt({ html: false, breaks: true })

function extractHeading(content: string): string {
  const firstLine = content.split("\n").find(line => line.trim().length > 0) || ""
  return firstLine.replace(/^#+\s*/, "").trim()
}

function resolveDisplayTitle(data: ArticleData): string {
  return data.title.trim() || extractHeading(data.article) || "未命名文章"
}

function countNonSpaceChars(text: string): number {
  return text.replace(/\s/g, "").length
}

function loadLocalTitle(articleId: string): string {
  try {
    const raw = localStorage.getItem("local_articles")
    if (!raw) return ""
    const list = JSON.parse(raw) as Array<{ id?: string; title?: string }>
    return list.find(item => item.id === articleId)?.title?.trim() || ""
  } catch {
    return ""
  }
}

export default function MobileEditorPage() {
  const { articleId = "" } = useParams<{ articleId: string; articleSlug?: string }>()
  const navigate = useNavigate()

  const [data, setData] = useState<ArticleData>(createEmptyArticleData)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [activeTab, setActiveTab] = useState<MobileEditorTab>("task")
  const [platform, setPlatform] = useState<EditorPlatform>("wechat")
  const [materialUrl, setMaterialUrl] = useState("")
  const [fetchingUrl, setFetchingUrl] = useState(false)
  const [refiningMaterials, setRefiningMaterials] = useState(false)
  const [generatingOutline, setGeneratingOutline] = useState(false)

  const savedDataRef = useRef<ArticleData>(createEmptyArticleData())
  const savingRef = useRef(false)
  const initializedTabRef = useRef(false)
  const isLocalArticle = articleId.startsWith("local:")

  const saveLocalArticle = useCallback((next: ArticleData) => {
    localStorage.setItem(getLocalArticleStorageKey(articleId), JSON.stringify(next))
    const nextTitle = resolveDisplayTitle(next)
    try {
      const raw = localStorage.getItem("local_articles")
      if (!raw) return
      const list = JSON.parse(raw) as Array<{ id: string; title?: string; status?: string }>
      const updated = list.map(item =>
        item.id === articleId
          ? { ...item, title: nextTitle, status: next.article.trim() ? "generated" : "draft" }
          : item,
      )
      localStorage.setItem("local_articles", JSON.stringify(updated))
    } catch {
      // Ignore local index sync error
    }
  }, [articleId])

  const loadArticle = useCallback(async () => {
    if (!articleId) {
      setLoadError("缺少文章 ID，无法加载。")
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      if (isLocalArticle) {
        const localData = loadLocalArticleData(articleId)
        if (!localData.title) localData.title = loadLocalTitle(articleId)
        setData(localData)
        savedDataRef.current = localData
        if (!initializedTabRef.current) {
          initializedTabRef.current = true
          setActiveTab(localData.article.trim() ? "article" : "task")
        }
      } else {
        const fetched = await fetchArticle(articleId)
        const normalized = normalizeArticleData(fetched)
        const pendingTitle = localStorage.getItem(`article_title_${articleId}`)?.trim()
        if (!normalized.title && pendingTitle) normalized.title = pendingTitle
        setData(normalized)
        savedDataRef.current = normalized
        if (!initializedTabRef.current) {
          initializedTabRef.current = true
          setActiveTab(normalized.article.trim() ? "article" : "task")
        }
      }
      setDirty(false)
    } catch (cause) {
      setLoadError(extractErrorMessage(cause, "文章加载失败，请重试"))
    } finally {
      setLoading(false)
    }
  }, [articleId, isLocalArticle])

  useEffect(() => {
    initializedTabRef.current = false
    void loadArticle()
  }, [loadArticle])

  useEffect(() => {
    if (loading || loadError) return
    const changed = JSON.stringify(data) !== JSON.stringify(savedDataRef.current)
    setDirty(changed)
  }, [data, loading, loadError])

  const handleSave = useCallback(async (silent = false): Promise<boolean> => {
    if (savingRef.current || loading || loadError || !articleId) return false
    savingRef.current = true
    setSaving(true)
    try {
      if (isLocalArticle) {
        saveLocalArticle(data)
      } else {
        await saveArticle(articleId, data)
        localStorage.removeItem(`article_title_${articleId}`)
      }
      savedDataRef.current = data
      setDirty(false)
      trackEvent("article_saved", {
        isLocal: isLocalArticle,
        lengthBucket: bucketCharLength(data.article.length),
      })
      if (!silent) toast.success(isLocalArticle ? "已保存到本地" : "草稿已保存")
      return true
    } catch (cause) {
      toast.error(extractErrorMessage(cause, "保存失败，请重试"))
      return false
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [articleId, data, isLocalArticle, loadError, loading, saveLocalArticle])

  const handleOpenGenerate = useCallback(async () => {
    if (!articleId || loadError || loading) return
    if (dirty) {
      const saved = await handleSave(true)
      if (!saved) return
    }
    navigate(`/m/articles/${encodeURIComponent(articleId)}/generate`)
  }, [articleId, dirty, handleSave, loadError, loading, navigate])

  const handleOpenPublish = useCallback(async () => {
    if (!articleId || loadError || loading) return
    if (dirty) {
      const saved = await handleSave(true)
      if (!saved) return
    }
    navigate(`/m/articles/${encodeURIComponent(articleId)}/publish`)
  }, [articleId, dirty, handleSave, loadError, loading, navigate])

  const handleOpenDesktopPreview = useCallback(async () => {
    if (!articleId || loadError || loading) return
    if (dirty) {
      const saved = await handleSave(true)
      if (!saved) return
    }
    navigate(`/previews/${encodeURIComponent(articleId)}`)
  }, [articleId, dirty, handleSave, loadError, loading, navigate])

  const handleFetchMaterialUrl = useCallback(async () => {
    if (fetchingUrl) return
    const trimmed = materialUrl.trim()
    if (!trimmed) {
      toast.warn("请先粘贴公众号或网页链接")
      return
    }
    const targetUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    setFetchingUrl(true)
    try {
      const result = await fetchMaterialUrl(targetUrl, loadAIConfig().jinaApiKey || "")
      const fetchedText = result.content.trim()
      if (!fetchedText) {
        toast.warn("未抓取到有效正文内容")
        return
      }
      const sourceLine = `【抓取来源】${result.url || targetUrl}`
      const block = `${sourceLine}\n${fetchedText}`
      setData(prev => ({
        ...prev,
        materials: prev.materials.trim()
          ? `${prev.materials.trim()}\n\n${block}`
          : block,
      }))
      setMaterialUrl("")
      toast.success("已抓取并追加到参考素材")
    } catch (cause) {
      toast.error(extractErrorMessage(cause, "抓取链接失败，请检查地址后重试"))
    } finally {
      setFetchingUrl(false)
    }
  }, [fetchingUrl, materialUrl])

  const handleRefineMaterials = useCallback(async () => {
    if (refiningMaterials || !articleId) return
    if (!data.materials.trim()) {
      toast.warn("请先填写或抓取参考素材")
      return
    }
    setRefiningMaterials(true)
    try {
      const refined = await refineArticleMaterials(articleId, data.materials, data.task, loadAIConfig())
      if (!refined.trim()) {
        toast.warn("AI 未返回整理结果，请重试")
        return
      }
      setData(prev => ({ ...prev, materials: refined.trim() }))
      toast.success("AI 已完成素材整理")
    } catch (cause) {
      toast.error(extractErrorMessage(cause, "AI 整理素材失败，请稍后重试"))
    } finally {
      setRefiningMaterials(false)
    }
  }, [articleId, data.materials, data.task, refiningMaterials])

  const handleGenerateOutline = useCallback(async () => {
    if (generatingOutline || !articleId) return
    if (!data.task.trim()) {
      toast.warn("请先填写写作任务或选题方向")
      return
    }
    setGeneratingOutline(true)
    try {
      const outline = await generateArticleOutline(articleId, data.task, loadAIConfig())
      const cleaned = outline.trim()
      if (!cleaned) {
        toast.warn("AI 未返回大纲内容，请重试")
        return
      }
      showConfirm({
        message: "大纲已生成，是否追加到写作任务？",
        detail: cleaned.length > 220 ? `${cleaned.slice(0, 220)}…` : cleaned,
        confirmText: "追加填入",
        cancelText: "取消",
        onConfirm: () => {
          setData(prev => ({
            ...prev,
            task: prev.task.trim()
              ? `${prev.task.trim()}\n\n【AI 大纲】\n${cleaned}`
              : cleaned,
          }))
          toast.success("已将大纲写入写作任务")
        },
      })
    } catch (cause) {
      toast.error(extractErrorMessage(cause, "AI 生成大纲失败，请稍后重试"))
    } finally {
      setGeneratingOutline(false)
    }
  }, [articleId, data.task, generatingOutline])

  const handleCopyBody = useCallback(async () => {
    const content = platform === "toutiao" ? data.articleToutiao : data.article
    if (!content.trim()) {
      toast.warn("当前版本还没有正文可复制")
      return
    }
    try {
      await navigator.clipboard.writeText(content)
      toast.success("已复制全文到剪贴板")
    } catch {
      toast.error("复制失败，请检查浏览器剪贴板权限")
    }
  }, [data.article, data.articleToutiao, platform])

  const displayTitle = resolveDisplayTitle(data)
  const currentBody = platform === "toutiao" ? data.articleToutiao : data.article
  const bodyCharCount = countNonSpaceChars(currentBody)
  const readingMinutes = Math.max(1, Math.ceil(bodyCharCount / 400))
  const taskCharCount = countNonSpaceChars(data.task)
  const materialsCharCount = countNonSpaceChars(data.materials)

  const previewHtml = useMemo(() => {
    if (!currentBody.trim()) return ""
    return sanitizeHtml(markdown.render(currentBody))
  }, [currentBody])

  const updateBody = (value: string) => {
    if (platform === "toutiao") {
      setData(prev => ({ ...prev, articleToutiao: value }))
    } else {
      setData(prev => ({ ...prev, article: value }))
    }
  }

  return (
    <div className="me-page">
      <header className="me-header">
        <Button
          variant="plain"
          className="me-icon-btn"
          onClick={() => navigate("/")}
          aria-label="返回工作台"
        >
          <ArrowLeft size={20} aria-hidden="true" />
        </Button>

        <div className="me-title-wrap">
          <h1 className="me-title">{displayTitle}</h1>
          {dirty && <span className="me-dirty-dot" aria-label="有未保存改动" />}
        </div>

        <Button
          variant="plain"
          className="me-save-top-btn"
          disabled={saving || loading || Boolean(loadError)}
          onClick={() => void handleSave()}
        >
          {saving ? <Loader2 size={16} className="me-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
          <span>{saving ? "保存中" : "保存"}</span>
        </Button>
      </header>

      <nav className="me-tabs" role="tablist" aria-label="编辑器视图切换">
        {([
          ["task", "任务与素材"],
          ["article", "正文编辑"],
          ["preview", "排版预览"],
        ] as const).map(([id, label]) => (
          <Button
            key={id}
            variant="plain"
            role="tab"
            className="me-tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
          >
            {label}
          </Button>
        ))}
      </nav>

      <main className="me-main">
        {loading ? (
          <div className="me-state-box" role="status">
            <Loader2 size={24} className="me-spin" aria-hidden="true" />
            <p>正在加载文章…</p>
          </div>
        ) : loadError ? (
          <div className="me-state-box me-state-error" role="alert">
            <AlertCircle size={26} aria-hidden="true" />
            <p>{loadError}</p>
            <Button variant="plain" className="me-retry-btn" onClick={() => void loadArticle()}>
              <RefreshCw size={16} aria-hidden="true" />
              <span>重新加载</span>
            </Button>
          </div>
        ) : activeTab === "task" ? (
          <section className="me-panel" aria-label="任务与素材">
            <div className="me-field-card">
              <div className="me-field-head">
                <label htmlFor="me-title-input" className="me-label">文章标题</label>
                <span className="me-count">{data.title.trim().length} 字</span>
              </div>
              <Input
                id="me-title-input"
                type="text"
                className="me-input"
                value={data.title}
                onChange={event => setData(prev => ({ ...prev, title: event.target.value }))}
                placeholder="输入文章标题（留空则自动取正文首行）"
              />
            </div>

            <div className="me-field-card">
              <div className="me-field-head">
                <label htmlFor="me-task-input" className="me-label">写作任务</label>
                <span className="me-count">{taskCharCount.toLocaleString("zh-CN")} 字</span>
              </div>
              <Textarea
                id="me-task-input"
                className="me-textarea me-textarea--task"
                value={data.task}
                onChange={event => setData(prev => ({ ...prev, task: event.target.value }))}
                placeholder="写明主题、目标读者、核心观点、语气风格或字数要求…"
              />
            </div>

            <div className="me-field-card">
              <div className="me-field-head">
                <label htmlFor="me-materials-input" className="me-label">参考素材</label>
                <span className="me-count">{materialsCharCount.toLocaleString("zh-CN")} 字</span>
              </div>
              <div className="me-url-fetch-bar">
                <div className="me-url-input-wrap">
                  <Link2 size={15} className="me-url-icon" aria-hidden="true" />
                  <Input
                    type="url"
                    className="me-url-input"
                    value={materialUrl}
                    onChange={event => setMaterialUrl(event.target.value)}
                    placeholder="粘贴公众号或网页链接抓素材…"
                    aria-label="抓取素材链接"
                    disabled={fetchingUrl}
                  />
                </div>
                <Button
                  variant="plain"
                  className="me-url-fetch-btn"
                  disabled={fetchingUrl || !materialUrl.trim()}
                  onClick={() => void handleFetchMaterialUrl()}
                >
                  {fetchingUrl ? <Loader2 size={15} className="me-spin" aria-hidden="true" /> : null}
                  <span>{fetchingUrl ? "抓取中" : "抓取"}</span>
                </Button>
              </div>
              <Textarea
                id="me-materials-input"
                className="me-textarea me-textarea--materials"
                value={data.materials}
                onChange={event => setData(prev => ({ ...prev, materials: event.target.value }))}
                placeholder="粘贴事实、数据、采访摘录、参考链接或零散笔记…"
              />
            </div>

            <div className="me-ai-tools-row" role="group" aria-label="AI 写作辅助">
              <Button
                variant="plain"
                className="me-ai-tool-btn"
                disabled={refiningMaterials || generatingOutline || !data.materials.trim()}
                onClick={() => void handleRefineMaterials()}
              >
                {refiningMaterials ? (
                  <Loader2 size={15} className="me-spin" aria-hidden="true" />
                ) : (
                  <Wand2 size={15} aria-hidden="true" />
                )}
                <span>{refiningMaterials ? "整理中…" : "AI 整理素材"}</span>
              </Button>
              <Button
                variant="plain"
                className="me-ai-tool-btn"
                disabled={generatingOutline || refiningMaterials || !data.task.trim()}
                onClick={() => void handleGenerateOutline()}
              >
                {generatingOutline ? (
                  <Loader2 size={15} className="me-spin" aria-hidden="true" />
                ) : (
                  <ListTree size={15} aria-hidden="true" />
                )}
                <span>{generatingOutline ? "生成中…" : "AI 生成大纲"}</span>
              </Button>
            </div>
          </section>
        ) : activeTab === "article" ? (
          <section className="me-panel me-panel--article" aria-label="正文编辑">
            <div className="me-platform-bar">
              <div className="me-segmented" role="group" aria-label="正文版本">
                <Button
                  variant="plain"
                  className="me-seg-btn"
                  aria-pressed={platform === "wechat"}
                  onClick={() => setPlatform("wechat")}
                >
                  公众号母稿
                </Button>
                <Button
                  variant="plain"
                  className="me-seg-btn"
                  aria-pressed={platform === "toutiao"}
                  onClick={() => setPlatform("toutiao")}
                >
                  今日头条正文
                </Button>
              </div>
              <div className="me-article-toolbar">
                <span className="me-word-stat">
                  {bodyCharCount.toLocaleString("zh-CN")} 字 · 约 {readingMinutes} 分钟
                </span>
                <div className="me-toolbar-actions">
                  <Button
                    variant="plain"
                    className="me-mini-btn"
                    disabled={!currentBody.trim()}
                    onClick={() => void handleCopyBody()}
                  >
                    <Copy size={14} aria-hidden="true" />
                    <span>复制全文</span>
                  </Button>
                  <Button
                    variant="plain"
                    className="me-mini-btn me-mini-btn--brand"
                    disabled={loading || Boolean(loadError)}
                    onClick={() => void handleOpenPublish()}
                  >
                    <Send size={14} aria-hidden="true" />
                    <span>排版并发布</span>
                  </Button>
                </div>
              </div>
            </div>

            <div className="me-editor-card">
              <Textarea
                aria-label={platform === "toutiao" ? "今日头条 Markdown 正文" : "公众号母稿 Markdown 正文"}
                className="me-body-textarea"
                value={currentBody}
                onChange={event => updateBody(event.target.value)}
                placeholder={
                  platform === "toutiao"
                    ? "在这里编写或粘贴今日头条正文（支持 Markdown）…"
                    : "在这里编写或粘贴公众号母稿正文（支持 Markdown）…"
                }
              />
            </div>
          </section>
        ) : (
          <section className="me-panel" aria-label="排版预览">
            <div className="me-platform-bar">
              <div className="me-segmented" role="group" aria-label="预览版本">
                <Button
                  variant="plain"
                  className="me-seg-btn"
                  aria-pressed={platform === "wechat"}
                  onClick={() => setPlatform("wechat")}
                >
                  公众号母稿
                </Button>
                <Button
                  variant="plain"
                  className="me-seg-btn"
                  aria-pressed={platform === "toutiao"}
                  onClick={() => setPlatform("toutiao")}
                >
                  今日头条正文
                </Button>
              </div>
              <span className="me-word-stat">{bodyCharCount.toLocaleString("zh-CN")} 字</span>
            </div>

            {previewHtml ? (
              <article className="me-preview-paper">
                <div
                  className="me-preview-content"
                  dangerouslySetInnerHTML={{ __html: previewHtml }}
                />
              </article>
            ) : (
              <div className="me-empty-preview">
                <FileText size={32} aria-hidden="true" />
                <p>当前版本还没有正文内容</p>
                <span>可以先在「正文编辑」手写，或点击下方「AI 全屏生成」快速起稿。</span>
              </div>
            )}

            <Button
              variant="plain"
              className="me-desktop-link-btn"
              onClick={() => void handleOpenDesktopPreview()}
            >
              <ExternalLink size={16} aria-hidden="true" />
              <span>去电脑端 / 高级排版发布</span>
            </Button>
          </section>
        )}
      </main>

      <footer className="me-bottom-bar">
        <Button
          variant="plain"
          className="me-btn-secondary"
          disabled={saving || loading || Boolean(loadError)}
          onClick={() => void handleSave()}
        >
          {saving ? (
            <Loader2 size={15} className="me-spin" aria-hidden="true" />
          ) : dirty ? (
            <Save size={15} aria-hidden="true" />
          ) : (
            <Check size={15} aria-hidden="true" />
          )}
          <span>{saving ? "保存中" : dirty ? "保存" : "已保存"}</span>
        </Button>

        <Button
          variant="plain"
          className="me-btn-ai"
          disabled={loading || Boolean(loadError)}
          onClick={() => void handleOpenGenerate()}
        >
          <Sparkles size={15} aria-hidden="true" />
          <span>AI 生成</span>
        </Button>

        <Button
          variant="plain"
          className="me-btn-primary"
          disabled={saving || loading || Boolean(loadError)}
          onClick={() => void handleOpenPublish()}
        >
          <Send size={15} aria-hidden="true" />
          <span>去发布</span>
        </Button>
      </footer>
    </div>
  )
}
