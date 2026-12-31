import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useNavigate, useParams, useSearchParams } from "react-router-dom"
import MarkdownIt from "markdown-it"
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
} from "lucide-react"
import {
  extractErrorMessage,
  fetchArticle,
  fetchWechatBindingStatus,
  generateCoverImage,
  saveArticle,
  publishToutiaoArticle,
  publishXiaohongshuNote,
  pushWechatDraft,
  uploadWechatThumb,
} from "../../utils/apiHelpers"
import {
  hasToutiaoCookies,
  hasXiaohongshuCookies,
  loadToutiaoCookies,
  loadWechatCredentials,
  loadXiaohongshuCookies,
} from "../../utils/accountBindings"
import { loadAIConfig } from "../../utils/aiConfig"
import { trackEvent } from "../../utils/analytics"
import {
  ArticleData,
  createEmptyArticleData,
  getLocalArticleStorageKey,
  loadLocalArticleData,
  normalizeArticleData,
} from "../../utils/articleData"
import {
  articleEditorUrl,
  resolvePublishPlatform,
  type PublishPlatform,
} from "../../utils/articleNavigation"
import { sanitizeHtml } from "../../utils/sanitizeHtml"
import {
  BUILTIN_TEMPLATES,
  fetchAllTemplates,
  type TemplateItem,
} from "../../utils/templateStore"
import { buildWechatExportHtml, copyWechatHtmlToClipboard } from "../../utils/wechatInliner"
import { renderWechatMarkdown } from "../../utils/wechatMarkdown"
import {
  DEFAULT_WECHAT_TEMPLATE_ID,
  WECHAT_SEMANTIC_BASE_CSS,
} from "../../../shared/defaultStyleTemplates"
import H5Studio from "../../components/H5Studio/H5Studio"
import type { WechatSliceDraft } from "../../components/H5Studio/sliceLayout"
import ClosingComic from "../../components/ClosingComic/ClosingComic"
import { withoutClosingComic } from "../../../shared/closingComic"
import Button from "../../components/Button/Button"
import { Input, Textarea } from "../../components/FormControls/FormControls"
import { toast } from "../../components/Toast/Toast"
import "./MobilePublishPage.css"

const PREVIEW_FONT_SIZE = 16
const TOUTIAO_TITLE_MAX = 30
const PREVIEW_SCOPE_ID = "mp-wemd-preview"

const plainMarkdown = new MarkdownIt({ html: false, breaks: true, linkify: true })

function getWxHeaders(): Record<string, string> {
  const credentials = loadWechatCredentials()
  if (!credentials) return {}
  return {
    "X-Wx-AppId": credentials.appId,
    "X-Wx-AppSecret": credentials.appSecret,
  }
}

function extractHeadingFromMarkdown(content: string): string {
  const lines = content.split("\n")
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const h1Match = line.match(/^#\s+(.+)$/)
    if (h1Match) return h1Match[1].trim()
  }
  const firstNonEmpty = lines.find(line => line.trim().length > 0) || ""
  return firstNonEmpty.replace(/^#+\s*/, "").trim()
}

function extractFirstImageUrl(content: string, renderedHtml: string): string {
  const mdMatch = content.match(/!\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/)
  if (mdMatch && mdMatch[1]) return mdMatch[1].trim()
  const htmlMatch = renderedHtml.match(/<img[^>]+src=["']([^"']+)["']/i)
  if (htmlMatch && htmlMatch[1]) return htmlMatch[1].trim()
  return ""
}

function extractDefaultSummary(content: string): string {
  const paragraphs = content
    .split(/\n{2,}/)
    .map(block => block.trim())
    .filter(block => block.length > 0 && !block.startsWith("#") && !block.startsWith("![") && !block.startsWith("```"))
  const first = paragraphs[0] || ""
  const plain = first
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`>#~=-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
  return plain.slice(0, 120)
}

function countChars(text: string): number {
  return text.replace(/\s/g, "").length
}

function getCoverStorageKey(articleId: string): string {
  return `cover_image_${articleId}`
}

function readStoredCover(articleId: string): string {
  if (!articleId) return ""
  try {
    return localStorage.getItem(getCoverStorageKey(articleId))?.trim() || ""
  } catch {
    return ""
  }
}

function saveStoredCover(articleId: string, imageUrl: string): void {
  if (!articleId || !imageUrl) return
  try {
    localStorage.setItem(getCoverStorageKey(articleId), imageUrl)
  } catch {
    // Ignore storage quota errors
  }
}

export default function MobilePublishPage() {
  const { articleId = "" } = useParams<{ articleId: string; articleSlug?: string }>()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const platform: PublishPlatform = resolvePublishPlatform(searchParams.get("platform"))
  const isLocalArticle = articleId.startsWith("local:")

  const [data, setData] = useState<ArticleData>(createEmptyArticleData)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [publishTitle, setPublishTitle] = useState("")
  const [xhsSummary, setXhsSummary] = useState("")

  // 模板列表与当前选中模板
  const [templates, setTemplates] = useState<TemplateItem[]>(BUILTIN_TEMPLATES)
  const [templateId, setTemplateId] = useState<string>(() => {
    const matched = BUILTIN_TEMPLATES.find(item => item.id === DEFAULT_WECHAT_TEMPLATE_ID)
    return matched ? matched.id : (BUILTIN_TEMPLATES[0]?.id ?? "best-practice")
  })

  // 封面图状态
  const [storedCoverUrl, setStoredCoverUrl] = useState<string>(() => readStoredCover(articleId))
  const [generatingCover, setGeneratingCover] = useState(false)

  // 三平台绑定状态
  const [wxBound, setWxBound] = useState<boolean>(() => Boolean(loadWechatCredentials()))
  const [ttBound, setTtBound] = useState<boolean>(() => hasToutiaoCookies())
  const [xhsBound, setXhsBound] = useState<boolean>(() => hasXiaohongshuCookies())

  // 发布 / 复制动作状态
  const [copiedWx, setCopiedWx] = useState(false)
  const [wxPushing, setWxPushing] = useState(false)
  const [wxPushed, setWxPushed] = useState(false)
  const [ttPushing, setTtPushing] = useState(false)
  const [ttPushed, setTtPushed] = useState(false)
  const [xhsPushing, setXhsPushing] = useState(false)
  const [xhsPushed, setXhsPushed] = useState(false)

  const wxPushLockRef = useRef(false)
  const copyTimerRef = useRef<number | null>(null)

  const handleSelectPlatform = useCallback(
    (next: PublishPlatform) => {
      setSearchParams({ platform: next }, { replace: true })
    },
    [setSearchParams],
  )

  // 加载文章数据
  const loadArticle = useCallback(async () => {
    if (!articleId) {
      setLoadError("缺少文章 ID，无法加载发布页。")
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const normalized = isLocalArticle
        ? loadLocalArticleData(articleId)
        : normalizeArticleData(await fetchArticle(articleId))
      setData(normalized)

      const primaryContent = normalized.article || normalized.articleToutiao
      const extracted = extractHeadingFromMarkdown(primaryContent)
      const initialTitle = normalized.title.trim() || extracted || "未命名文章"
      setPublishTitle(initialTitle)
      setXhsSummary(prev => (prev.trim() ? prev : extractDefaultSummary(normalized.article)))
      setStoredCoverUrl(readStoredCover(articleId))
    } catch (err) {
      setLoadError(extractErrorMessage(err, "文章加载失败，请返回重试"))
    } finally {
      setLoading(false)
    }
  }, [articleId, isLocalArticle])

  useEffect(() => {
    void loadArticle()
  }, [loadArticle])

  // 加载排版模板（内置兜底 + 远端同步）
  useEffect(() => {
    let active = true
    fetchAllTemplates()
      .then(all => {
        if (!active || all.length === 0) return
        setTemplates(all)
        setTemplateId(current => {
          if (all.some(item => item.id === current)) return current
          const fallback = all.find(item => item.id === DEFAULT_WECHAT_TEMPLATE_ID) ?? all[0]
          return fallback ? fallback.id : current
        })
      })
      .catch(() => {
        // Keep BUILTIN_TEMPLATES fallback
      })
    return () => {
      active = false
    }
  }, [])

  // 检测各平台绑定状态
  useEffect(() => {
    let active = true
    const headers = getWxHeaders()
    setTtBound(hasToutiaoCookies())
    setXhsBound(hasXiaohongshuCookies())

    fetchWechatBindingStatus(headers)
      .then(status => {
        if (!active) return
        setWxBound(Boolean(status.bound))
      })
      .catch(() => {
        if (!active) return
        setWxBound(Boolean(loadWechatCredentials()))
      })

    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  // 平台对应的正文内容
  const wechatContent = data.article
  const hasDedicatedToutiao = Boolean(data.articleToutiao.trim())
  const toutiaoContent = hasDedicatedToutiao ? data.articleToutiao : data.article
  const xhsContent = data.article

  // 当前选中模板与样式
  const activeTemplate = useMemo(() => {
    return templates.find(item => item.id === templateId) ?? templates[0] ?? BUILTIN_TEMPLATES[0]
  }, [templates, templateId])

  const effectiveWechatCss = useMemo(() => {
    const templateCss = activeTemplate ? activeTemplate.css : ""
    return `${WECHAT_SEMANTIC_BASE_CSS}\n${templateCss}`
  }, [activeTemplate])

  const scopedPreviewCss = useMemo(() => {
    return effectiveWechatCss.replace(/#wemd\b/g, `#${PREVIEW_SCOPE_ID}`)
  }, [effectiveWechatCss])

  const wechatRawHtml = useMemo(() => {
    return renderWechatMarkdown(wechatContent, undefined, templateId, publishTitle)
  }, [wechatContent, templateId, publishTitle])

  const wechatSanitizedHtml = useMemo(() => {
    return sanitizeHtml(wechatRawHtml)
  }, [wechatRawHtml])

  const toutiaoPreviewHtml = useMemo(() => {
    if (!toutiaoContent.trim()) return ""
    return sanitizeHtml(plainMarkdown.render(toutiaoContent))
  }, [toutiaoContent])

  const xhsPreviewHtml = useMemo(() => {
    if (!xhsContent.trim()) return ""
    return sanitizeHtml(plainMarkdown.render(xhsContent))
  }, [xhsContent])

  // 封面图优先级：localStorage > 正文首图
  const coverImageUrl = useMemo(() => {
    if (storedCoverUrl) return storedCoverUrl
    const body = withoutClosingComic(wechatContent)
    return extractFirstImageUrl(body, body === wechatContent ? wechatRawHtml : renderWechatMarkdown(body))
  }, [storedCoverUrl, wechatContent, wechatRawHtml])

  const currentPlatformBound =
    platform === "wechat" ? wxBound : platform === "toutiao" ? ttBound : xhsBound

  const toutiaoTitleLength = publishTitle.trim().length
  const toutiaoTitleExceeded = platform === "toutiao" && toutiaoTitleLength > TOUTIAO_TITLE_MAX

  const handleBackToEditor = useCallback(() => {
    navigate(articleEditorUrl(articleId))
  }, [navigate, articleId])

  const handleGoAccount = useCallback(() => {
    navigate("/account")
  }, [navigate])

  // AI 生成封面
  const handleGenerateCover = useCallback(async () => {
    if (generatingCover) return
    const trimmedTitle = publishTitle.trim() || "文章封面"
    const sourceArticle = wechatContent.trim() || toutiaoContent.trim()
    if (!sourceArticle) {
      toast.warn("正文为空，暂时无法生成封面图")
      return
    }
    setGeneratingCover(true)
    try {
      const result = await generateCoverImage({
        title: trimmedTitle,
        article: sourceArticle,
        aiConfig: loadAIConfig(),
        articleId,
      })
      if (!result.imageUrl) {
        throw new Error("未获取到生成的封面图地址")
      }
      setStoredCoverUrl(result.imageUrl)
      saveStoredCover(articleId, result.imageUrl)
      toast.success("AI 封面已生成并应用")
    } catch (err) {
      toast.error(extractErrorMessage(err, "AI 封面生成失败，请稍后重试"))
    } finally {
      setGeneratingCover(false)
    }
  }, [generatingCover, publishTitle, wechatContent, toutiaoContent, articleId])

  // 复制微信富文本排版
  const handleCopyWechatHtml = useCallback(() => {
    if (!wechatRawHtml.trim()) {
      toast.warn("正文为空，无法复制排版")
      return
    }
    try {
      const ok = copyWechatHtmlToClipboard(wechatRawHtml, effectiveWechatCss, PREVIEW_FONT_SIZE)
      if (!ok) {
        toast.error("复制失败，请检查浏览器剪贴板权限")
        return
      }
      setCopiedWx(true)
      toast.success("已复制微信排版，可直接粘贴到公众号编辑器")
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedWx(false)
      }, 2200)
    } catch (err) {
      toast.error(extractErrorMessage(err, "复制排版失败"))
    }
  }, [wechatRawHtml, effectiveWechatCss])

  // 推送到微信草稿箱
  const handlePushWechatDraft = useCallback(async (slices?: WechatSliceDraft) => {
    if (wxPushLockRef.current || wxPushing) return false
    if (!wxBound) {
      toast.warn("尚未绑定微信公众号，请先前往账号页绑定", {
        action: { label: "去绑定", onClick: handleGoAccount },
      })
      return false
    }
    const trimmedTitle = publishTitle.trim()
    if (!trimmedTitle) {
      toast.warn("请先填写发布标题")
      return false
    }
    if (!slices && !wechatRawHtml.trim()) {
      toast.warn("正文为空，无法推送草稿")
      return false
    }

    wxPushLockRef.current = true
    setWxPushing(true)
    try {
      const headers = getWxHeaders()
      const inlinedHtml = slices ? await slices.getContent() : buildWechatExportHtml(wechatRawHtml, effectiveWechatCss, PREVIEW_FONT_SIZE)
      let thumbMediaId: string | undefined

      if (coverImageUrl) {
        try {
          thumbMediaId = await uploadWechatThumb(coverImageUrl, headers)
        } catch (uploadErr) {
          toast.warn(
            `封面上传失败，将使用默认封面继续推送：${extractErrorMessage(uploadErr, "上传异常")}`,
          )
        }
      }

      const result = await pushWechatDraft(
        {
          title: trimmedTitle,
          content: inlinedHtml,
          digest: trimmedTitle,
          thumbMediaId,
          articleId: isLocalArticle ? undefined : articleId,
          sourceArticle: wechatContent,
          templateId: slices?.templateId ?? activeTemplate?.id,
          coverImageUrl: coverImageUrl || undefined,
        },
        headers,
      )

      setWxPushed(true)
      trackEvent("article_published", { channel: "wechat_draft", success: true })

      if (Array.isArray(result.failed_images) && result.failed_images.length > 0) {
        toast.warn(`草稿已推送，但有 ${result.failed_images.length} 张正文图片转存失败`)
      } else {
        toast.success("已推送到微信草稿箱！可前往公众号后台群发", {
          action: {
            label: "去公众平台",
            onClick: () => window.open("https://mp.weixin.qq.com", "_blank"),
          },
        })
      }
      return true
    } catch (err) {
      trackEvent("article_published", { channel: "wechat_draft", success: false })
      if (slices) throw err
      toast.error(extractErrorMessage(err, "推送微信草稿箱失败"))
      return false
    } finally {
      wxPushLockRef.current = false
      setWxPushing(false)
    }
  }, [
    wxPushing,
    wxBound,
    handleGoAccount,
    publishTitle,
    wechatRawHtml,
    effectiveWechatCss,
    coverImageUrl,
    isLocalArticle,
    articleId,
    wechatContent,
    activeTemplate,
  ])

  // 发布到今日头条
  const handlePublishToutiao = useCallback(async () => {
    if (ttPushing) return
    if (!ttBound) {
      toast.warn("尚未绑定今日头条账号，请先前往账号页绑定", {
        action: { label: "去绑定", onClick: handleGoAccount },
      })
      return
    }
    const trimmedTitle = publishTitle.trim()
    if (!trimmedTitle) {
      toast.warn("请先填写头条标题")
      return
    }
    if (trimmedTitle.length > TOUTIAO_TITLE_MAX) {
      toast.warn(`今日头条标题不能超过 ${TOUTIAO_TITLE_MAX} 字，当前 ${trimmedTitle.length} 字`)
      return
    }
    if (!toutiaoContent.trim()) {
      toast.warn("正文为空，无法发布到今日头条")
      return
    }

    setTtPushing(true)
    try {
      const result = await publishToutiaoArticle({
        title: trimmedTitle,
        content: toutiaoContent,
        cookies: loadToutiaoCookies(),
        coverImageUrl: coverImageUrl || null,
      })
      setTtPushed(true)
      trackEvent("article_published", { channel: "toutiao", success: true })
      toast.success(result.message || "文章已发布到今日头条！", {
        action: {
          label: "去头条号",
          onClick: () =>
            window.open(
              result.url || "https://mp.toutiao.com/profile_v4/graphic/articles",
              "_blank",
            ),
        },
      })
    } catch (err) {
      trackEvent("article_published", { channel: "toutiao", success: false })
      toast.error(extractErrorMessage(err, "今日头条发布失败，请检查账号绑定"))
    } finally {
      setTtPushing(false)
    }
  }, [ttPushing, ttBound, handleGoAccount, publishTitle, toutiaoContent, coverImageUrl])

  // 发布小红书长文
  const handlePublishXiaohongshu = useCallback(async () => {
    if (xhsPushing) return
    if (!xhsBound) {
      toast.warn("尚未绑定小红书账号，请先前往账号页绑定", {
        action: { label: "去绑定", onClick: handleGoAccount },
      })
      return
    }
    const trimmedTitle = publishTitle.trim()
    if (trimmedTitle.length < 2) {
      toast.warn("小红书长文标题至少需要 2 个字")
      return
    }
    if (!xhsContent.trim()) {
      toast.warn("正文为空，无法发布小红书长文")
      return
    }

    setXhsPushing(true)
    try {
      const trimmedSummary = xhsSummary.trim()
      const result = await publishXiaohongshuNote({
        cookies: loadXiaohongshuCookies(),
        contentType: "article",
        title: trimmedTitle,
        content: xhsContent,
        imageUrls: [],
        articleOptions: {
          summary: trimmedSummary,
          templateName: "经典",
          coverType: coverImageUrl ? "with_image" : "without_image",
          showAuthor: true,
          showReadingTime: true,
          showSummary: Boolean(trimmedSummary),
          finalTitle: trimmedTitle,
          topics: [],
          original: true,
        },
      })
      setXhsPushed(true)
      trackEvent("article_published", { channel: "xiaohongshu", success: true })
      const noteUrl = result.noteUrl
      toast.success("已发布小红书长文！", {
        action: noteUrl
          ? { label: "查看笔记", onClick: () => window.open(noteUrl, "_blank") }
          : undefined,
      })
    } catch (err) {
      trackEvent("article_published", { channel: "xiaohongshu", success: false })
      toast.error(extractErrorMessage(err, "小红书长文发布失败，请稍后重试"))
    } finally {
      setXhsPushing(false)
    }
  }, [xhsPushing, xhsBound, handleGoAccount, publishTitle, xhsContent, xhsSummary, coverImageUrl])

  return (
    <div className="mp-page">
      {/* 顶部固定导航栏 (54px) */}
      <header className="mp-header">
        <Button
          variant="plain"
          type="button"
          className="mp-back-btn"
          onClick={handleBackToEditor}
          aria-label="返回编辑"
        >
          <ArrowLeft size={18} />
          <span>返回编辑</span>
        </Button>

        <h1 className="mp-header-title">排版与发布</h1>

        <Button
          variant="plain"
          type="button"
          className="mp-status-pill"
          onClick={handleGoAccount}
          aria-label={currentPlatformBound ? "当前平台已绑定" : "当前平台未绑定，点击去绑定"}
        >
          <span
            className={`mp-status-dot ${currentPlatformBound ? "mp-status-dot--ok" : "mp-status-dot--warn"}`}
          />
          <span>{currentPlatformBound ? "已绑定" : "未绑定"}</span>
        </Button>
      </header>

      {/* 平台切换条 */}
      <nav className="mp-platform-bar" role="tablist" aria-label="发布平台">
        <Button
          variant="plain"
          type="button"
          role="tab"
          aria-selected={platform === "wechat"}
          className={`mp-platform-pill ${platform === "wechat" ? "mp-platform-pill--active" : ""}`}
          onClick={() => handleSelectPlatform("wechat")}
        >
          微信公众号
        </Button>
        <Button
          variant="plain"
          type="button"
          role="tab"
          aria-selected={platform === "toutiao"}
          className={`mp-platform-pill ${platform === "toutiao" ? "mp-platform-pill--active" : ""}`}
          onClick={() => handleSelectPlatform("toutiao")}
        >
          今日头条
        </Button>
        <Button
          variant="plain"
          type="button"
          role="tab"
          aria-selected={platform === "xiaohongshu"}
          className={`mp-platform-pill ${platform === "xiaohongshu" ? "mp-platform-pill--active" : ""}`}
          onClick={() => handleSelectPlatform("xiaohongshu")}
        >
          小红书
        </Button>
      </nav>

      {/* 主内容区 */}
      <main className="mp-main">
        {loading ? (
          <div className="mp-state-card">
            <Loader2 size={24} className="mp-spin" />
            <p className="mp-state-text">正在加载文章与排版模板…</p>
          </div>
        ) : loadError ? (
          <div className="mp-state-card mp-state-card--error">
            <AlertCircle size={24} />
            <p className="mp-state-text">{loadError}</p>
            <div className="mp-state-actions">
              <Button variant="plain" type="button" className="mp-secondary-btn" onClick={() => void loadArticle()}>
                <RefreshCw size={15} />
                <span>重新加载</span>
              </Button>
              <Button variant="plain" type="button" className="mp-secondary-btn" onClick={handleBackToEditor}>
                <span>返回编辑</span>
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* 标题编辑卡 */}
            <section className="mp-card">
              <div className="mp-card-head">
                <label className="mp-card-label" htmlFor="mp-publish-title">
                  发布标题
                </label>
                {platform === "toutiao" ? (
                  <span
                    className={`mp-char-counter ${toutiaoTitleExceeded ? "mp-char-counter--over" : ""}`}
                  >
                    {toutiaoTitleLength}/{TOUTIAO_TITLE_MAX} 字
                  </span>
                ) : (
                  <span className="mp-char-counter">{publishTitle.trim().length} 字</span>
                )}
              </div>
              <Input
                id="mp-publish-title"
                type="text"
                className={`mp-title-input ${toutiaoTitleExceeded ? "mp-title-input--over" : ""}`}
                value={publishTitle}
                onChange={e => setPublishTitle(e.target.value)}
                placeholder="输入发布标题…"
              />
              {toutiaoTitleExceeded ? (
                <p className="mp-field-error">
                  今日头条标题需控制在 {TOUTIAO_TITLE_MAX} 字以内，请精简后再发布。
                </p>
              ) : null}
            </section>

            {/* ── 微信公众号发布区 ── */}
            {platform === "wechat" ? (
              <>
                {!wxBound ? (
                  <section className="mp-bind-banner">
                    <div className="mp-bind-banner-copy">
                      <span className="mp-bind-banner-title">尚未绑定微信公众号</span>
                      <span className="mp-bind-banner-desc">
                        绑定后可一键推送草稿箱，仍可先复制排版粘贴发布。
                      </span>
                    </div>
                    <Button variant="plain" type="button" className="mp-bind-btn" onClick={handleGoAccount}>
                      去绑定
                    </Button>
                  </section>
                ) : null}

                {/* 封面图卡片 */}
                <section className="mp-card">
                  <div className="mp-card-head">
                    <span className="mp-card-label">文章封面</span>
                    <Button
                      variant="plain"
                      type="button"
                      className="mp-cover-gen-btn"
                      onClick={() => void handleGenerateCover()}
                      disabled={generatingCover}
                    >
                      {generatingCover ? (
                        <Loader2 size={14} className="mp-spin" />
                      ) : (
                        <Sparkles size={14} />
                      )}
                      <span>{generatingCover ? "生成中…" : "AI 生成封面"}</span>
                    </Button>
                  </div>

                  {coverImageUrl ? (
                    <div className="mp-cover-frame">
                      <img src={coverImageUrl} alt="文章封面预览" className="mp-cover-img" />
                    </div>
                  ) : (
                    <div className="mp-cover-empty">
                      <ImageIcon size={20} />
                      <span>暂无封面，点击上方「AI 生成封面」或使用正文首图</span>
                    </div>
                  )}
                </section>

                {/* 排版样式选择 */}
                <section className="mp-card mp-card--tight">
                  <div className="mp-card-head mp-card-head--padded">
                    <span className="mp-card-label">排版样式</span>
                    <H5Studio articleId={articleId} onSaveSheets={handlePushWechatDraft} className="mp-cover-gen-btn" markdown={wechatContent} title={publishTitle}
                      templateId={templateId} onSelectWechat={setTemplateId} />
                  </div>
                  <div className="mp-template-strip" role="listbox" aria-label="微信排版模板">
                    {templates.map(tpl => {
                      const selected = tpl.id === activeTemplate?.id
                      return (
                        <Button
                          key={tpl.id}
                          variant="plain"
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`mp-template-chip ${selected ? "mp-template-chip--active" : ""}`}
                          onClick={() => setTemplateId(tpl.id)}
                        >
                          <span
                            className="mp-template-swatch"
                            style={{ backgroundColor: tpl.accentColor }}
                          />
                          <span>{tpl.name}</span>
                        </Button>
                      )
                    })}
                  </div>
                </section>

                <section className="mp-card mp-card--tight">
                  <div className="mp-card-head mp-card-head--padded">
                    <span className="mp-card-label">文章结尾</span>
                    <ClosingComic className="mp-cover-gen-btn" articleId={articleId} markdown={wechatContent} title={publishTitle}
                      accentColor={activeTemplate?.accentColor} onApply={async next => {
                        if (isLocalArticle) {
                          const latest = loadLocalArticleData(articleId)
                          if (latest.article !== wechatContent) throw new Error("正文已在别处修改，请刷新后重新生成")
                          localStorage.setItem(getLocalArticleStorageKey(articleId), JSON.stringify({ ...latest, article: next }))
                        } else await saveArticle(articleId, { article: next, expectedArticle: wechatContent })
                        setData(prev => prev.article === wechatContent ? { ...prev, article: next } : prev)
                        setWxPushed(false)
                      }} />
                  </div>
                </section>

                {/* 实时微信文章预览卡 */}
                <section className="mp-preview-card">
                  <div className="mp-preview-bar">
                    <span className="mp-card-label">手机端实时预览</span>
                    <span className="mp-char-counter">{countChars(wechatContent)} 字</span>
                  </div>
                  <style>{scopedPreviewCss}</style>
                  {wechatSanitizedHtml ? (
                    <>
                      {publishTitle.trim() && <h2 className="mp-wechat-title">{publishTitle}</h2>}
                      <article
                        id={PREVIEW_SCOPE_ID}
                        className="mp-wemd-body"
                        style={{ fontSize: `${PREVIEW_FONT_SIZE}px`, paddingInline: templateId.startsWith("h5-") ? 16 : undefined }}
                        dangerouslySetInnerHTML={{ __html: wechatSanitizedHtml }}
                      />
                    </>
                  ) : (
                    <div className="mp-empty-preview">正文为空，请先返回编辑器撰写内容。</div>
                  )}
                </section>
              </>
            ) : null}

            {/* ── 今日头条发布区 ── */}
            {platform === "toutiao" ? (
              <>
                <section className="mp-card">
                  <div className="mp-bind-row">
                    <div className="mp-bind-row-left">
                      <span
                        className={`mp-status-dot ${ttBound ? "mp-status-dot--ok" : "mp-status-dot--warn"}`}
                      />
                      <span className="mp-bind-row-title">
                        {ttBound ? "今日头条账号已绑定" : "尚未绑定今日头条账号"}
                      </span>
                    </div>
                    {!ttBound ? (
                      <Button variant="plain" type="button" className="mp-bind-btn" onClick={handleGoAccount}>
                        去绑定
                      </Button>
                    ) : (
                      <span className="mp-source-badge">
                        {hasDedicatedToutiao ? "使用头条专属正文" : "使用通用正文"}
                      </span>
                    )}
                  </div>
                </section>

                <section className="mp-preview-card">
                  <div className="mp-preview-bar">
                    <span className="mp-card-label">正文预览</span>
                    <span className="mp-char-counter">{countChars(toutiaoContent)} 字</span>
                  </div>
                  {toutiaoPreviewHtml ? (
                    <article
                      className="mp-plain-preview"
                      dangerouslySetInnerHTML={{ __html: toutiaoPreviewHtml }}
                    />
                  ) : (
                    <div className="mp-empty-preview">正文为空，请先返回编辑器撰写内容。</div>
                  )}
                </section>
              </>
            ) : null}

            {/* ── 小红书长文发布区 ── */}
            {platform === "xiaohongshu" ? (
              <>
                <section className="mp-card">
                  <div className="mp-bind-row">
                    <div className="mp-bind-row-left">
                      <span
                        className={`mp-status-dot ${xhsBound ? "mp-status-dot--ok" : "mp-status-dot--warn"}`}
                      />
                      <span className="mp-bind-row-title">
                        {xhsBound ? "小红书账号已绑定" : "尚未绑定小红书账号"}
                      </span>
                    </div>
                    {!xhsBound ? (
                      <Button variant="plain" type="button" className="mp-bind-btn" onClick={handleGoAccount}>
                        去绑定
                      </Button>
                    ) : (
                      <span className="mp-source-badge">长文笔记模式</span>
                    )}
                  </div>
                </section>

                <section className="mp-card">
                  <div className="mp-card-head">
                    <label className="mp-card-label" htmlFor="mp-xhs-summary">
                      长文摘要（可选）
                    </label>
                    <span className="mp-char-counter">{xhsSummary.trim().length} 字</span>
                  </div>
                  <Textarea
                    id="mp-xhs-summary"
                    className="mp-summary-textarea"
                    rows={3}
                    value={xhsSummary}
                    onChange={e => setXhsSummary(e.target.value)}
                    placeholder="填写展示在长文开头的导语摘要…"
                  />
                </section>

                <section className="mp-preview-card">
                  <div className="mp-preview-bar">
                    <span className="mp-card-label">长文正文预览</span>
                    <span className="mp-char-counter">{countChars(xhsContent)} 字</span>
                  </div>
                  {xhsPreviewHtml ? (
                    <article
                      className="mp-plain-preview"
                      dangerouslySetInnerHTML={{ __html: xhsPreviewHtml }}
                    />
                  ) : (
                    <div className="mp-empty-preview">正文为空，请先返回编辑器撰写内容。</div>
                  )}
                </section>
              </>
            ) : null}
          </>
        )}
      </main>

      {/* 底部固定操作栏 */}
      {!loading && !loadError ? (
        <footer className="mp-bottom-bar">
          {platform === "wechat" ? (
            <div className="mp-bottom-dual">
              <Button
                variant="plain"
                type="button"
                className="mp-secondary-action"
                onClick={handleCopyWechatHtml}
                disabled={!wechatRawHtml.trim()}
              >
                {copiedWx ? <Check size={16} /> : <Copy size={16} />}
                <span>{copiedWx ? "已复制排版" : "复制微信排版"}</span>
              </Button>
              <Button
                variant="plain"
                type="button"
                className="mp-primary-action"
                onClick={() => void handlePushWechatDraft()}
                disabled={wxPushing}
              >
                {wxPushing ? (
                  <Loader2 size={16} className="mp-spin" />
                ) : wxPushed ? (
                  <Check size={16} />
                ) : (
                  <Send size={16} />
                )}
                <span>
                  {wxPushing ? "推送中…" : wxPushed ? "再次推送草稿箱" : "推送到微信草稿箱"}
                </span>
              </Button>
            </div>
          ) : null}

          {platform === "toutiao" ? (
            <Button
              variant="plain"
              type="button"
              className="mp-primary-action mp-primary-action--full"
              onClick={() => void handlePublishToutiao()}
              disabled={ttPushing || toutiaoTitleExceeded}
            >
              {ttPushing ? (
                <Loader2 size={16} className="mp-spin" />
              ) : ttPushed ? (
                <Check size={16} />
              ) : (
                <Send size={16} />
              )}
              <span>
                {ttPushing ? "发布中…" : ttPushed ? "重新发布到今日头条" : "发布到今日头条"}
              </span>
            </Button>
          ) : null}

          {platform === "xiaohongshu" ? (
            <Button
              variant="plain"
              type="button"
              className="mp-primary-action mp-primary-action--full"
              onClick={() => void handlePublishXiaohongshu()}
              disabled={xhsPushing}
            >
              {xhsPushing ? (
                <Loader2 size={16} className="mp-spin" />
              ) : xhsPushed ? (
                <Check size={16} />
              ) : (
                <Send size={16} />
              )}
              <span>
                {xhsPushing ? "发布中…" : xhsPushed ? "再次发布小红书长文" : "发布小红书长文"}
              </span>
            </Button>
          ) : null}
        </footer>
      ) : null}
    </div>
  )
}
