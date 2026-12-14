import { useEffect, useId, useMemo, useState } from "react"
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Crop,
  Eye,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react"
import Button from "../Button/Button"
import { Input } from "../FormControls/FormControls"
import { toast } from "../Toast/Toast"
import { generateTitleLabCandidates, type TitleLabCandidate } from "../../utils/apiHelpers"
import { loadAIConfig } from "../../utils/aiConfig"
import "./WeChatFeedSimulator.css"

export interface WeChatFeedSimulatorProps {
  title: string
  content: string
  coverImageUrl?: string | null
  accountName?: string
  onApplyTitle?: (nextTitle: string) => void
  onClose: () => void
}

const DEFAULT_COVER_URL = "/assets/ui/article-cover-default.webp"
const GOLDEN_TITLE_LIMIT = 28

const CLICKBAIT_KEYWORDS: ReadonlyArray<string> = [
  "震惊",
  "速看",
  "不转不是",
  "千万别",
  "惊呆了",
  "太可怕",
  "必看",
  "全网疯传",
  "紧急扩散",
  "刚刚曝光",
  "后悔没早看",
  "沸腾了",
  "炸裂",
]

const ANGLE_GUIDE: ReadonlyArray<{ name: string; desc: string }> = [
  { name: "克制专栏", desc: "专业理性、去情绪化，建立长期信任感" },
  { name: "反常识破局", desc: "温和打破惯性认知，激发深度阅读欲" },
  { name: "实用信息增量", desc: "清晰标出方法、路径或可复用结论" },
  { name: "场景共鸣", desc: "切入读者真实工作或生活决策现场" },
  { name: "数据锚点", desc: "依托文内真实数字与细节增强说服力" },
]

interface LocalCheckItem {
  id: string
  tone: "ok" | "warn" | "risk"
  text: string
}

interface LocalTitleCheck {
  overall: "low" | "medium" | "high"
  overallLabel: string
  items: LocalCheckItem[]
}

function extractArticleDigest(markdown: string): string {
  if (!markdown.trim()) return ""
  const withoutFrontmatter = markdown.replace(/^---[\s\S]*?---\s*/, "")
  const withoutCode = withoutFrontmatter.replace(/```[\s\S]*?```/g, " ")
  const lines = withoutCode
    .split(/\r?\n/)
    .map(raw =>
      raw
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/^#{1,6}\s+/, "")
        .replace(/^>\s*/, "")
        .replace(/^\s*[-*+]\s+/, "")
        .replace(/^\s*\d+\.\s+/, "")
        .replace(/<[^>]+>/g, "")
        .replace(/[*_`~]/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(line => line.length >= 6 && !/^[-=]{3,}$/.test(line))

  const firstParagraph = lines.find(line => line.length >= 16) ?? lines[0] ?? ""
  if (!firstParagraph) return ""

  const sentenceMatch = firstParagraph.match(/^.{12,68}?[。！？!?]/)
  if (sentenceMatch) return sentenceMatch[0].trim()
  return firstParagraph.length > 56 ? `${firstParagraph.slice(0, 56).trim()}…` : firstParagraph
}

function analyzeLocalTitle(rawTitle: string): LocalTitleCheck {
  const cleaned = rawTitle.trim()
  const len = cleaned.length
  const items: LocalCheckItem[] = []

  let hasWarn = false
  let hasRisk = false

  if (len === 0) {
    hasWarn = true
    items.push({ id: "len", tone: "warn", text: "标题为空，建议补充 14–28 字的核心陈述" })
  } else if (len > GOLDEN_TITLE_LIMIT) {
    hasWarn = true
    items.push({
      id: "len",
      tone: "warn",
      text: `当前 ${len} 字（超出 ${len - GOLDEN_TITLE_LIMIT} 字），小屏订阅号与次条极易触发省略号截断`,
    })
  } else if (len < 10) {
    hasWarn = true
    items.push({
      id: "len",
      tone: "warn",
      text: `当前 ${len} 字偏短，信息增量可能不足，建议控制在 14–28 字`,
    })
  } else {
    items.push({
      id: "len",
      tone: "ok",
      text: `长度 ${len} 字，落在 28 字黄金两行安全区间内`,
    })
  }

  const matchedBait = CLICKBAIT_KEYWORDS.filter(word => cleaned.includes(word))
  if (matchedBait.length > 0) {
    hasRisk = true
    items.push({
      id: "bait",
      tone: "risk",
      text: `命中诱导词「${matchedBait.slice(0, 3).join("、")}」，易触发低质判定并损耗专业信用`,
    })
  } else {
    items.push({
      id: "bait",
      tone: "ok",
      text: "未命中常见标题党诱导词（如震惊、速看、千万别等）",
    })
  }

  const repeatedPunct = /[!！?？]{2,}/.test(cleaned)
  const exclamationCount = (cleaned.match(/[!！]/g) ?? []).length
  if (repeatedPunct || exclamationCount >= 2) {
    hasWarn = true
    items.push({
      id: "punct",
      tone: "warn",
      text: "情绪标点偏密集，建议精简感叹号或连续问号以保持克制",
    })
  } else {
    items.push({
      id: "punct",
      tone: "ok",
      text: "标点与情绪节奏克制，符合深度专栏阅读预期",
    })
  }

  if (hasRisk) {
    return { overall: "high", overallLabel: "标题党风险", items }
  }
  if (hasWarn) {
    return { overall: "medium", overallLabel: "建议微调", items }
  }
  return { overall: "low", overallLabel: "克制稳妥", items }
}

function getRiskMeta(risk: TitleLabCandidate["clickbaitRisk"]): {
  label: string
  className: string
} {
  if (risk === "high") return { label: "标题党风险", className: "wfs-pill wfs-pill--high" }
  if (risk === "medium") return { label: "中风险", className: "wfs-pill wfs-pill--medium" }
  return { label: "低风险", className: "wfs-pill wfs-pill--low" }
}

function getScoreBarClass(score: number): string {
  if (score >= 80) return "wfs-score-fill wfs-score-fill--high"
  if (score >= 60) return "wfs-score-fill wfs-score-fill--mid"
  return "wfs-score-fill wfs-score-fill--low"
}

function extractErrorMessage(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const maybeResp = (err as { response?: { data?: { error?: unknown; message?: unknown } } }).response
    if (typeof maybeResp?.data?.error === "string" && maybeResp.data.error.trim()) {
      return maybeResp.data.error.trim()
    }
    if (typeof maybeResp?.data?.message === "string" && maybeResp.data.message.trim()) {
      return maybeResp.data.message.trim()
    }
  }
  if (err instanceof Error && err.message.trim()) return err.message.trim()
  return "标题生成失败，请检查 AI 模型配置后重试"
}

interface CoverImageProps {
  src: string | null
  alt: string
  compact?: boolean
  onError: () => void
}

function CoverImage({ src, alt, compact = false, onError }: CoverImageProps) {
  if (!src) {
    return (
      <div className={`wfs-cover-placeholder ${compact ? "wfs-cover-placeholder--compact" : ""}`.trim()}>
        <ImageIcon size={compact ? 16 : 22} aria-hidden="true" />
        {!compact && <span>暂无封面图</span>}
      </div>
    )
  }
  return <img className="wfs-wx-cover-img" src={src} alt={alt} onError={onError} />
}

export default function WeChatFeedSimulator({
  title,
  content,
  coverImageUrl,
  accountName,
  onApplyTitle,
  onClose,
}: WeChatFeedSimulatorProps) {
  const dialogTitleId = useId()
  const titleInputId = useId()
  const digestInputId = useId()

  const autoDigest = useMemo(() => extractArticleDigest(content), [content])

  const [draftTitle, setDraftTitle] = useState<string>(title)
  const [draftDigest, setDraftDigest] = useState<string>(() => extractArticleDigest(content))
  const [showSafeZone, setShowSafeZone] = useState<boolean>(true)
  const [coverError, setCoverError] = useState<boolean>(false)
  const [fallbackError, setFallbackError] = useState<boolean>(false)

  const [candidates, setCandidates] = useState<TitleLabCandidate[]>([])
  const [generating, setGenerating] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string>("")

  useEffect(() => {
    setCoverError(false)
  }, [coverImageUrl])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [onClose])

  const trimmedTitle = draftTitle.trim()
  const titleLen = trimmedTitle.length
  const isOverLimit = titleLen > GOLDEN_TITLE_LIMIT
  const hasCustomCover = Boolean(coverImageUrl?.trim()) && !coverError
  const activeCoverSrc = hasCustomCover
    ? (coverImageUrl?.trim() ?? null)
    : !fallbackError
      ? DEFAULT_COVER_URL
      : null

  const displayAccount = accountName?.trim() || "深度专栏编辑部"
  const avatarChar = displayAccount.slice(0, 1)
  const previewTitle = trimmedTitle || "暂未输入标题，在上方输入框实时测试微信折行效果"
  const effectiveDigest = draftDigest.trim() || autoDigest || "点击阅读全文，查看核心观点与实操细节。"
  const isModifiedFromOriginal = trimmedTitle !== title.trim()

  const localCheck = useMemo(() => analyzeLocalTitle(draftTitle), [draftTitle])

  const handleCoverError = () => {
    if (hasCustomCover) {
      setCoverError(true)
    } else {
      setFallbackError(true)
    }
  }

  const handleGenerate = async () => {
    const seedTitle = trimmedTitle || title.trim()
    if (!seedTitle && !content.trim()) {
      toast.warn("请先提供文章标题或正文内容")
      return
    }
    setGenerating(true)
    setErrorMsg("")
    try {
      const result = await generateTitleLabCandidates(
        { title: seedTitle, content },
        loadAIConfig(),
      )
      if (result.length === 0) {
        const msg = "AI 未返回有效标题方案，请重试"
        setErrorMsg(msg)
        toast.error(msg)
        return
      }
      setCandidates(result)
      toast.success(`已生成 ${result.length} 组差异化对比标题`)
    } catch (err: unknown) {
      const msg = extractErrorMessage(err)
      setErrorMsg(msg)
      toast.error(msg)
    } finally {
      setGenerating(false)
    }
  }

  const handlePreviewCandidate = (candidate: TitleLabCandidate) => {
    setDraftTitle(candidate.title)
  }

  const handleApply = (nextTitle: string) => {
    const cleaned = nextTitle.trim()
    if (!cleaned) {
      toast.warn("标题不能为空")
      return
    }
    setDraftTitle(cleaned)
    if (onApplyTitle) {
      onApplyTitle(cleaned)
      toast.success("已采用新标题")
      onClose()
    } else {
      toast.success("已切换为该标题进行预演")
    }
  }

  const handleResetTitle = () => {
    setDraftTitle(title)
  }

  return (
    <div
      className="wfs-overlay"
      onClick={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="wfs-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={dialogTitleId}
      >
        {/* Header */}
        <header className="wfs-header">
          <div className="wfs-header-left">
            <span className="wfs-header-badge" aria-hidden="true">
              <Smartphone size={18} />
            </span>
            <div className="wfs-header-copy">
              <h2 id={dialogTitleId} className="wfs-title">
                发布前实机模拟 &amp; 标题实验室
              </h2>
              <p className="wfs-subtitle">
                在 3 秒决策场景中检查标题折行、封面 1:1 裁切安全区与标题克制度
              </p>
            </div>
          </div>

          <div className="wfs-header-actions">
            {onApplyTitle && isModifiedFromOriginal && trimmedTitle.length > 0 && (
              <Button
                variant="brand"
                className="wfs-header-apply"
                onClick={() => handleApply(trimmedTitle)}
              >
                <Check size={14} aria-hidden="true" />
                采用当前标题
              </Button>
            )}
            <Button
              variant="plain"
              className="wfs-close-btn"
              onClick={onClose}
              aria-label="关闭发布前实机模拟器"
            >
              <X size={18} aria-hidden="true" />
            </Button>
          </div>
        </header>

        {/* Editable Top Bar */}
        <div className="wfs-toolbar">
          <div className="wfs-field">
            <div className="wfs-field-label-row">
              <label htmlFor={titleInputId} className="wfs-field-label">
                测试标题
              </label>
              <span
                className={`wfs-count-badge ${
                  titleLen === 0
                    ? "wfs-count-badge--empty"
                    : isOverLimit
                      ? "wfs-count-badge--warn"
                      : "wfs-count-badge--ok"
                }`}
              >
                {titleLen === 0
                  ? "0 字 · 待输入"
                  : isOverLimit
                    ? `${titleLen} 字 · 可能截断`
                    : `${titleLen} 字 · 黄金两行`}
              </span>
            </div>
            <Input
              id={titleInputId}
              className="wfs-toolbar-input"
              value={draftTitle}
              onChange={event => setDraftTitle(event.target.value)}
              placeholder="输入或点击右侧候选标题，实时观察 3 个微信入口折行…"
              maxLength={80}
            />
          </div>

          <div className="wfs-field">
            <div className="wfs-field-label-row">
              <label htmlFor={digestInputId} className="wfs-field-label">
                摘要预览
              </label>
              <span className="wfs-field-hint">留空自动取正文首句</span>
            </div>
            <Input
              id={digestInputId}
              className="wfs-toolbar-input"
              value={draftDigest}
              onChange={event => setDraftDigest(event.target.value)}
              placeholder={autoDigest || "用于好友/群聊转发卡片的 2 行摘要预览"}
              maxLength={120}
            />
          </div>

          <Button
            variant="plain"
            role="switch"
            aria-checked={showSafeZone}
            className={`wfs-safezone-toggle ${showSafeZone ? "is-on" : ""}`.trim()}
            onClick={() => setShowSafeZone(prev => !prev)}
          >
            <Crop size={14} aria-hidden="true" />
            <span>显示 1:1 裁切安全线</span>
            <span className="wfs-switch-track" aria-hidden="true">
              <span className="wfs-switch-thumb" />
            </span>
          </Button>
        </div>

        {/* Main 60/40 Split Workspace */}
        <div className="wfs-body">
          {/* Left Column (60%): 3 Authentic WeChat Entry Scenes */}
          <section className="wfs-scenes-pane" aria-label="微信 3 场景实机预览">
            {!hasCustomCover && (
              <div className="wfs-cover-fallback-note">
                <ImageIcon size={14} aria-hidden="true" />
                <span>当前文章尚未设置可用封面，已使用示例封面模拟 2.35:1 与 1:1 裁切比例。</span>
              </div>
            )}

            {/* Scene 1: Subscription Feed Headline (2.35:1) */}
            <div className="wfs-scene-section">
              <div className="wfs-scene-head">
                <div className="wfs-scene-title-group">
                  <span className="wfs-scene-index">场景 1</span>
                  <h3 className="wfs-scene-name">订阅号消息流（头条大图 2.35 : 1）</h3>
                </div>
                <span className="wfs-scene-meta">375px 手机宽度 · 两行截断检测</span>
              </div>

              <div className="wfs-scene-stage">
                <article className="wfs-wx-feed-card">
                  <div className="wfs-wx-account-bar">
                    <div className="wfs-wx-account-info">
                      <span className="wfs-wx-avatar" aria-hidden="true">
                        {avatarChar}
                      </span>
                      <span className="wfs-wx-account-name">{displayAccount}</span>
                      <span className="wfs-wx-time">刚刚</span>
                    </div>
                    <span className="wfs-wx-dots" aria-hidden="true">
                      ···
                    </span>
                  </div>

                  <div className="wfs-wx-cover-box">
                    <CoverImage
                      src={activeCoverSrc}
                      alt="订阅号头条封面预览"
                      onError={handleCoverError}
                    />
                    {showSafeZone && (
                      <div className="wfs-safezone-layer" aria-hidden="true">
                        <div className="wfs-safezone-wing" />
                        <div className="wfs-safezone-square">
                          <span className="wfs-safezone-tag">次条/转发 1:1 裁切区</span>
                        </div>
                        <div className="wfs-safezone-wing" />
                      </div>
                    )}
                  </div>

                  <div className="wfs-wx-headline-body">
                    <p
                      className={`wfs-wx-headline-title ${
                        trimmedTitle ? "" : "is-placeholder"
                      }`.trim()}
                    >
                      {previewTitle}
                    </p>
                    {isOverLimit && (
                      <div className="wfs-truncation-alert" role="status">
                        <AlertTriangle size={13} aria-hidden="true" />
                        <span>
                          当前 {titleLen} 字（超出 28 字阈值），小屏订阅号末尾可能被截断
                        </span>
                      </div>
                    )}
                  </div>
                </article>
              </div>
            </div>

            {/* Scene 2: Secondary Item Row (1:1 Center Crop) */}
            <div className="wfs-scene-section">
              <div className="wfs-scene-head">
                <div className="wfs-scene-title-group">
                  <span className="wfs-scene-index">场景 2</span>
                  <h3 className="wfs-scene-name">次条小图消息流（1:1 居中裁切实景）</h3>
                </div>
                <span className="wfs-scene-meta">右侧 56×56px · 检查封面文字是否被切边</span>
              </div>

              <div className="wfs-scene-stage">
                <article className="wfs-wx-sub-card">
                  <div className="wfs-wx-sub-context">
                    <span>{displayAccount} · 次条推送位置</span>
                    <span>1:1 居中裁切</span>
                  </div>
                  <div className="wfs-wx-sub-row">
                    <p
                      className={`wfs-wx-sub-title ${trimmedTitle ? "" : "is-placeholder"}`.trim()}
                    >
                      {previewTitle}
                    </p>
                    <div
                      className={`wfs-wx-sub-thumb ${showSafeZone ? "is-safezone-ring" : ""}`.trim()}
                    >
                      <CoverImage
                        src={activeCoverSrc}
                        alt="次条 1:1 裁切缩略图预览"
                        compact
                        onError={handleCoverError}
                      />
                    </div>
                  </div>
                </article>
              </div>
            </div>

            {/* Scene 3: Moments Link Bar & Chat Forward Card */}
            <div className="wfs-scene-section">
              <div className="wfs-scene-head">
                <div className="wfs-scene-title-group">
                  <span className="wfs-scene-index">场景 3</span>
                  <h3 className="wfs-scene-name">微信朋友圈 &amp; 好友转发卡片</h3>
                </div>
                <span className="wfs-scene-meta">社交二次传播场景 · 首图辨识度与摘要</span>
              </div>

              <div className="wfs-social-grid">
                {/* 朋友圈链接条 */}
                <div className="wfs-social-panel">
                  <span className="wfs-social-label">朋友圈链接条（44×44px）</span>
                  <article className="wfs-moments-card">
                    <span className="wfs-moments-avatar" aria-hidden="true">
                      读
                    </span>
                    <div className="wfs-moments-content">
                      <span className="wfs-moments-author">读者视角</span>
                      <span className="wfs-moments-note">这篇拆解挺扎实，值得留存。</span>
                      <div className="wfs-moments-link-bar">
                        <div className="wfs-moments-thumb">
                          <CoverImage
                            src={activeCoverSrc}
                            alt="朋友圈链接缩略图预览"
                            compact
                            onError={handleCoverError}
                          />
                        </div>
                        <p className="wfs-moments-title">{previewTitle}</p>
                      </div>
                      <div className="wfs-moments-footer">
                        <span>刚刚</span>
                        <span className="wfs-moments-action-stub" aria-hidden="true">
                          ··
                        </span>
                      </div>
                    </div>
                  </article>
                </div>

                {/* 好友/群聊转发大卡片 */}
                <div className="wfs-social-panel">
                  <span className="wfs-social-label">好友 / 群聊转发卡片（240px）</span>
                  <div className="wfs-chat-stage">
                    <article className="wfs-chat-bubble">
                      <p className="wfs-chat-title">{previewTitle}</p>
                      <div className="wfs-chat-middle">
                        <p className="wfs-chat-digest">{effectiveDigest}</p>
                        <div className="wfs-chat-thumb">
                          <CoverImage
                            src={activeCoverSrc}
                            alt="好友转发卡片缩略图预览"
                            compact
                            onError={handleCoverError}
                          />
                        </div>
                      </div>
                      <div className="wfs-chat-footer">
                        <span className="wfs-chat-footer-dot" aria-hidden="true">
                          公
                        </span>
                        <span>公众号</span>
                      </div>
                    </article>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Right Column (40%): AI Multi-Angle Title Lab */}
          <aside className="wfs-lab-pane" aria-label="AI 多角度标题实验室">
            <div className="wfs-lab-header">
              <div className="wfs-lab-heading">
                <h3 className="wfs-lab-title">AI 标题实验室</h3>
                <p className="wfs-lab-sub">5 组差异化角度 · 好奇心 / 信息增量 / 克制度</p>
              </div>
              <Button
                variant="brand"
                className="wfs-lab-gen-btn"
                onClick={handleGenerate}
                disabled={generating}
              >
                {generating ? (
                  <RefreshCw size={14} className="wfs-spin" aria-hidden="true" />
                ) : (
                  <Sparkles size={14} aria-hidden="true" />
                )}
                {generating
                  ? "正在推演…"
                  : candidates.length > 0
                    ? "重新生成 5 组"
                    : "生成 5 组对比标题"}
              </Button>
            </div>

            <div className="wfs-lab-body">
              {/* Instant Local Heuristic Title Check */}
              <div className="wfs-check-card">
                <div className="wfs-check-head">
                  <span className="wfs-check-title">
                    {localCheck.overall === "low" ? (
                      <ShieldCheck size={14} aria-hidden="true" />
                    ) : (
                      <ShieldAlert size={14} aria-hidden="true" />
                    )}
                    当前标题本地体检
                  </span>
                  <span className={`wfs-pill wfs-pill--${localCheck.overall}`}>
                    {localCheck.overallLabel}
                  </span>
                </div>
                <ul className="wfs-check-list">
                  {localCheck.items.map(item => (
                    <li key={item.id} className="wfs-check-item">
                      {item.tone === "ok" ? (
                        <CheckCircle2
                          size={13}
                          className="wfs-check-icon wfs-check-icon--ok"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertTriangle
                          size={13}
                          className={`wfs-check-icon ${
                            item.tone === "risk" ? "wfs-check-icon--risk" : "wfs-check-icon--warn"
                          }`}
                          aria-hidden="true"
                        />
                      )}
                      <span>{item.text}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {errorMsg && (
                <div className="wfs-error-box" role="alert">
                  <AlertTriangle size={15} aria-hidden="true" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Loading Skeletons */}
              {generating && (
                <div className="wfs-skeleton-list" aria-busy="true" aria-label="正在生成对比标题">
                  {[0, 1, 2].map(idx => (
                    <div key={idx} className="wfs-skeleton-card">
                      <div className="wfs-skeleton-line wfs-skeleton-line--short" />
                      <div className="wfs-skeleton-line wfs-skeleton-line--title" />
                      <div className="wfs-skeleton-line wfs-skeleton-line--mid" />
                    </div>
                  ))}
                </div>
              )}

              {/* Before Generating: Quiet 5-Angle Guide */}
              {!generating && candidates.length === 0 && (
                <div className="wfs-empty-card">
                  <div>
                    <h4 className="wfs-empty-title">一次生成 5 种专栏切入角度</h4>
                    <p className="wfs-empty-desc">
                      基于当前正文提炼差异化备选标题，不虚构数据、不做低质诱导。点击任意标题可即时在左侧 3 个微信入口实景预演。
                    </p>
                  </div>
                  <ul className="wfs-angle-list">
                    {ANGLE_GUIDE.map(angle => (
                      <li key={angle.name} className="wfs-angle-row">
                        <span className="wfs-angle-tag">{angle.name}</span>
                        <span className="wfs-angle-note">{angle.desc}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* After Generating: Candidate List */}
              {!generating && candidates.length > 0 && (
                <>
                  <div className="wfs-cand-meta-bar">
                    <span className="wfs-cand-meta-text">
                      共 {candidates.length} 组候选 · 点击标题即时在左侧预演
                    </span>
                    {isModifiedFromOriginal && (
                      <Button
                        variant="plain"
                        className="wfs-reset-btn"
                        onClick={handleResetTitle}
                      >
                        <RotateCcw size={12} aria-hidden="true" />
                        还原原标题
                      </Button>
                    )}
                  </div>

                  <div className="wfs-cand-list">
                    {candidates.map((cand, index) => {
                      const riskMeta = getRiskMeta(cand.clickbaitRisk)
                      const isPreviewing = trimmedTitle === cand.title.trim()
                      const candLen = cand.title.trim().length

                      return (
                        <article
                          key={`${cand.angle}-${index}`}
                          className={`wfs-cand-card ${isPreviewing ? "is-previewing" : ""}`.trim()}
                        >
                          <div className="wfs-cand-top">
                            <div className="wfs-cand-tags">
                              <span className="wfs-pill wfs-pill--angle">{cand.angle}</span>
                              <span className={riskMeta.className}>{riskMeta.label}</span>
                            </div>
                            <span
                              className={`wfs-cand-len ${
                                candLen > GOLDEN_TITLE_LIMIT ? "is-long" : ""
                              }`.trim()}
                            >
                              {candLen} 字
                            </span>
                          </div>

                          <Button
                            variant="plain"
                            className="wfs-cand-title-btn"
                            onClick={() => handlePreviewCandidate(cand)}
                            title="点击在左侧 3 个微信场景中即时预演"
                          >
                            {cand.title}
                          </Button>

                          <div className="wfs-scores" aria-label="三维评分">
                            <div className="wfs-score-axis">
                              <div className="wfs-score-head">
                                <span className="wfs-score-label">好奇心</span>
                                <span className="wfs-score-val">{cand.curiosity}</span>
                              </div>
                              <div className="wfs-score-track">
                                <div
                                  className={getScoreBarClass(cand.curiosity)}
                                  style={{ width: `${cand.curiosity}%` }}
                                />
                              </div>
                            </div>

                            <div className="wfs-score-axis">
                              <div className="wfs-score-head">
                                <span className="wfs-score-label">信息增量</span>
                                <span className="wfs-score-val">{cand.value}</span>
                              </div>
                              <div className="wfs-score-track">
                                <div
                                  className={getScoreBarClass(cand.value)}
                                  style={{ width: `${cand.value}%` }}
                                />
                              </div>
                            </div>

                            <div className="wfs-score-axis">
                              <div className="wfs-score-head">
                                <span className="wfs-score-label">克制度</span>
                                <span className="wfs-score-val">{cand.restraint}</span>
                              </div>
                              <div className="wfs-score-track">
                                <div
                                  className={getScoreBarClass(cand.restraint)}
                                  style={{ width: `${cand.restraint}%` }}
                                />
                              </div>
                            </div>
                          </div>

                          {cand.reason && <p className="wfs-cand-reason">{cand.reason}</p>}

                          <div className="wfs-cand-actions">
                            <Button
                              variant="secondary"
                              className="wfs-cand-btn"
                              onClick={() => handlePreviewCandidate(cand)}
                              aria-pressed={isPreviewing}
                            >
                              <Eye size={13} aria-hidden="true" />
                              {isPreviewing ? "预演中" : "预演效果"}
                            </Button>
                            <Button
                              variant="brand"
                              className="wfs-cand-btn"
                              onClick={() => handleApply(cand.title)}
                            >
                              <Check size={13} aria-hidden="true" />
                              采用此标题
                            </Button>
                          </div>
                        </article>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}
