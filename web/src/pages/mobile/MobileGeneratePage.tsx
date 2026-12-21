import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useNavigate, useParams } from "react-router-dom"
import MarkdownIt from "markdown-it"
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  Settings2,
  Sparkles,
  Square,
  Zap,
} from "lucide-react"
import Button from "../../components/Button/Button"
import { Checkbox, Collapse } from "../../components/FormControls/FormControls"
import {
  createGenerationCandidates,
  extractErrorMessage,
  fetchArticle,
  fetchGenerationCandidates,
  saveArticle,
  streamGenerationCandidate,
} from "../../utils/apiHelpers"
import { aiRequestConfig, loadAIConfig } from "../../utils/aiConfig"
import {
  ArticleData,
  createEmptyArticleData,
  getLocalArticleStorageKey,
  loadLocalArticleData,
  normalizeArticleData,
} from "../../utils/articleData"
import { articleEditorUrl } from "../../utils/articleNavigation"
import { bucketCharLength, classifyErrorCategory, trackEvent } from "../../utils/analytics"
import { sanitizeHtml } from "../../utils/sanitizeHtml"
import type {
  ArticleImageMode,
  ArticleWritingMode,
  CandidateTarget,
  GenerationCandidate,
} from "../../../shared/generationCandidate"
import {
  EXPLORATION_PRESETS,
  getExplorationPreset,
  type ExplorationPresetChoice,
} from "../../../shared/writingExploration"
import CandidateTrajectory from "../../components/GenerateModal/CandidateTrajectory"
import SourceList from "../../components/GenerateModal/SourceList"
import { toast } from "../../components/Toast/Toast"
import "./MobileGeneratePage.css"

type MobileGenerateTab = "setup" | "draft" | "trace" | "candidates"

const markdown = new MarkdownIt({ html: false, breaks: true })

const STATUS_LABELS: Record<GenerationCandidate["status"], string> = {
  queued: "排队中",
  generating: "生成中",
  complete: "已完成",
  interrupted: "已中断",
}

function DraftReadingContent({ content, label }: { content: string; label: string }) {
  const html = useMemo(() => sanitizeHtml(markdown.render(content)), [content])
  return <div className="mg-paper" aria-label={label} dangerouslySetInnerHTML={{ __html: html }} />
}

export default function MobileGeneratePage() {
  const { articleId = "" } = useParams<{ articleId: string }>()
  const navigate = useNavigate()

  const [articleData, setArticleData] = useState<ArticleData>(createEmptyArticleData)
  const [rows, setRows] = useState<GenerationCandidate[]>([])
  const [activeId, setActiveId] = useState("")
  const [tab, setTab] = useState<MobileGenerateTab>("setup")

  const [platform, setPlatform] = useState<CandidateTarget>("wechat")
  const [writingAgent, setWritingAgent] = useState(true)
  const [writingMode, setWritingMode] = useState<ArticleWritingMode>("standard")
  const [count, setCount] = useState(1)
  const [explorationPreset, setExplorationPreset] = useState<ExplorationPresetChoice>("auto")
  const [imageMode, setImageMode] = useState<ArticleImageMode>("web")
  const [imageCount, setImageCount] = useState(3)
  const [browserTools, setBrowserTools] = useState(false)
  const [terminalTools, setTerminalTools] = useState(false)
  const [toolsExpanded, setToolsExpanded] = useState(false)

  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState("")
  const [now, setNow] = useState(() => Date.now())

  const controllersRef = useRef(new Map<string, AbortController>())
  const stoppedRef = useRef(false)
  const startingRef = useRef(false)
  const mountedRef = useRef(true)

  const isLocalArticle = articleId.startsWith("local:")
  const active = rows.find(row => row.id === activeId)
  const busy = creating || rows.some(row => row.status === "generating")

  const updateRow = useCallback((id: string, patch: Partial<GenerationCandidate>) => {
    if (!mountedRef.current) return
    setRows(previous => previous.map(row => (row.id === id ? { ...row, ...patch } : row)))
  }, [])

  const loadAll = useCallback(async () => {
    if (!articleId) {
      setError("缺少文章 ID")
      setLoading(false)
      return
    }
    setLoading(true)
    setError("")
    try {
      const [fetchedArticle, candidates] = await Promise.all([
        isLocalArticle
          ? Promise.resolve(loadLocalArticleData(articleId))
          : fetchArticle(articleId).then(normalizeArticleData),
        fetchGenerationCandidates(articleId).catch(() => [] as GenerationCandidate[]),
      ])
      if (!mountedRef.current) return
      setArticleData(fetchedArticle)
      setRows(candidates)
      setActiveId(previous =>
        candidates.some(row => row.id === previous) ? previous : candidates[0]?.id || "",
      )
    } catch (cause) {
      if (mountedRef.current) setError(extractErrorMessage(cause, "加载数据失败，请重试"))
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [articleId, isLocalArticle])

  useEffect(() => {
    mountedRef.current = true
    void loadAll()
    const running = controllersRef.current
    return () => {
      mountedRef.current = false
      stoppedRef.current = true
      running.forEach(controller => controller.abort())
    }
  }, [loadAll])

  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [busy])

  const reloadCandidates = useCallback(async () => {
    if (!articleId || busy) return
    setError("")
    try {
      const candidates = await fetchGenerationCandidates(articleId)
      if (!mountedRef.current) return
      setRows(candidates)
      setActiveId(previous =>
        candidates.some(row => row.id === previous) ? previous : candidates[0]?.id || "",
      )
    } catch (cause) {
      if (mountedRef.current) setError(extractErrorMessage(cause, "刷新候选稿失败"))
    }
  }, [articleId, busy])

  const runCandidate = useCallback(
    async (candidate: GenerationCandidate): Promise<GenerationCandidate | null> => {
      if (controllersRef.current.has(candidate.id)) return null
      const controller = new AbortController()
      let completed: GenerationCandidate | null = null
      const startedAt = Date.now()
      const requestAiConfig = aiRequestConfig(loadAIConfig()) as Record<string, unknown>

      controllersRef.current.set(candidate.id, controller)
      updateRow(candidate.id, { status: "generating", finishedAt: undefined, message: "等待模型输出" })

      try {
        await streamGenerationCandidate(
          articleId,
          candidate.id,
          requestAiConfig,
          controller.signal,
          event => {
            if (event.candidate) {
              updateRow(candidate.id, event.candidate)
              if (event.event === "done") {
                completed = event.candidate
                trackEvent("article_generate_completed", {
                  platform: event.candidate.platform,
                  writingAgent,
                  durationMs: Date.now() - startedAt,
                  contentLength: event.candidate.content.length,
                  qualityScore: event.candidate.qualityReport?.overall,
                  sourceCount: event.candidate.researchSources?.length || 0,
                })
              }
            }
            if (event.event === "chunk" && event.text && mountedRef.current) {
              setRows(previous =>
                previous.map(row =>
                  row.id === candidate.id
                    ? {
                        ...row,
                        content: row.content + event.text,
                        firstChunkAt: row.firstChunkAt || new Date().toISOString(),
                        message: "正在写作",
                      }
                    : row,
                ),
              )
            }
            if (event.step && mountedRef.current) {
              const step = event.step
              setRows(previous =>
                previous.map(row => {
                  if (row.id !== candidate.id) return row
                  const trace = row.trace || []
                  return {
                    ...row,
                    trace: trace.some(item => item.id === step.id)
                      ? trace.map(item => (item.id === step.id ? step : item))
                      : [...trace.slice(-39), step],
                  }
                }),
              )
            }
            if (event.event === "status" && event.message) {
              updateRow(candidate.id, { message: event.message })
            }
            if (event.event === "error") {
              trackEvent("article_generate_failed", {
                platform: candidate.platform,
                writingAgent,
                errorCategory: classifyErrorCategory(event.message || ""),
              })
              updateRow(candidate.id, { status: "interrupted", message: event.message || "生成中断" })
            }
          },
        )
      } catch (cause) {
        const finishedAt = new Date().toISOString()
        const message = controller.signal.aborted ? "已停止，可继续生成" : extractErrorMessage(cause)
        if (!controller.signal.aborted) {
          trackEvent("article_generate_failed", {
            platform: candidate.platform,
            writingAgent,
            errorCategory: classifyErrorCategory(message),
          })
        }
        if (mountedRef.current) {
          setRows(previous =>
            previous.map(row =>
              row.id === candidate.id
                ? {
                    ...row,
                    status: "interrupted",
                    finishedAt,
                    message,
                    trace: row.trace?.map(step =>
                      step.status === "running" ? { ...step, status: "interrupted" } : step,
                    ),
                  }
                : row,
            ),
          )
        }
      } finally {
        controllersRef.current.delete(candidate.id)
      }
      return completed
    },
    [articleId, updateRow, writingAgent],
  )

  const handleStop = useCallback(() => {
    stoppedRef.current = true
    controllersRef.current.forEach(controller => controller.abort())
  }, [])

  const handleStart = useCallback(async () => {
    if (startingRef.current || busy || loading || !articleId) return
    if (!writingAgent && !articleData.materials.trim()) return

    startingRef.current = true
    stoppedRef.current = false
    setCreating(true)
    setError("")

    try {
      trackEvent("article_generate_started", {
        platform,
        count,
        writingAgent,
        writingMode,
        imageMode,
        explorationPreset,
        browserTools: writingAgent ? browserTools : false,
        terminalTools: writingAgent ? terminalTools : false,
        materialsLengthBucket: bucketCharLength(articleData.materials.trim().length),
      })

      const created = await createGenerationCandidates(articleId, {
        task: articleData.task,
        materials: articleData.materials,
        sourceArticle: articleData.article,
        platform,
        count,
        selectedRagContext: "",
        referenceArticleIds: [],
        writingAgent,
        writingMode,
        imageMode,
        imageCount,
        browserTools: writingAgent ? browserTools : false,
        terminalTools: writingAgent ? terminalTools : false,
        explorationPreset,
      })

      if (stoppedRef.current || !mountedRef.current) return
      if (created.length > 0) {
        setRows(previous => [...created, ...previous])
        setActiveId(created[0].id)
        setTab("draft")
        await Promise.all(created.map(candidate => runCandidate(candidate)))
      }
    } catch (cause) {
      if (mountedRef.current) setError(extractErrorMessage(cause, "启动生成失败，请重试"))
    } finally {
      startingRef.current = false
      if (mountedRef.current) setCreating(false)
    }
  }, [
    articleData.article,
    articleData.materials,
    articleData.task,
    articleId,
    browserTools,
    busy,
    count,
    explorationPreset,
    imageCount,
    imageMode,
    loading,
    platform,
    runCandidate,
    terminalTools,
    writingAgent,
    writingMode,
  ])

  const isPairReady = useCallback(
    (row: GenerationCandidate) =>
      !row.pairId ||
      rows.some(item => item.pairId === row.pairId && item.id !== row.id && item.status === "complete"),
    [rows],
  )

  const handleApply = useCallback(
    async (candidate: GenerationCandidate) => {
      if (candidate.status !== "complete" || applying || !isPairReady(candidate)) return
      setApplying(true)
      setError("")
      try {
        const pair = candidate.pairId
          ? rows.find(row => row.pairId === candidate.pairId && row.id !== candidate.id)
          : undefined

        let nextArticle = articleData.article
        let nextToutiao = articleData.articleToutiao
        let selectedCandidateId = candidate.id

        if (candidate.pairId && pair?.status === "complete") {
          const wechat = candidate.platform === "wechat" ? candidate : pair
          const toutiao = candidate.platform === "toutiao" ? candidate : pair
          nextArticle = wechat.content
          nextToutiao = toutiao.content
          selectedCandidateId = wechat.id
        } else if (candidate.platform === "toutiao") {
          nextToutiao = candidate.content
        } else {
          nextArticle = candidate.content
        }

        const nextData: ArticleData = {
          ...articleData,
          article: nextArticle,
          articleToutiao: nextToutiao,
        }

        if (isLocalArticle) {
          localStorage.setItem(getLocalArticleStorageKey(articleId), JSON.stringify(nextData))
        } else {
          await saveArticle(articleId, {
            ...nextData,
            selectedCandidateId,
          })
        }

        trackEvent("article_candidate_applied", {
          platform: candidate.pairId ? "both" : candidate.platform,
          writingMode: candidate.writingMode || writingMode,
          qualityScore: candidate.qualityReport?.overall,
        })

        handleStop()
        toast.success("已选用并写入正文")
        navigate(articleEditorUrl(articleId))
      } catch (cause) {
        setError(extractErrorMessage(cause, "选用失败，候选稿仍保留"))
      } finally {
        if (mountedRef.current) setApplying(false)
      }
    },
    [applying, articleData, articleId, handleStop, isLocalArticle, isPairReady, navigate, rows, writingMode],
  )

  const handleCopy = useCallback(async (content: string) => {
    if (!content) return
    try {
      await navigator.clipboard.writeText(content)
      toast.success("已复制全文")
    } catch {
      toast.error("复制失败，请手动选中复制")
    }
  }, [])

  const materialsLen = articleData.materials.trim().length
  const missingMaterialsInDirectMode = !writingAgent && materialsLen === 0

  return (
    <div className="mg-page">
      <header className="mg-header">
        <Button
          variant="plain"
          className="mg-back-btn"
          onClick={() => {
            handleStop()
            navigate(articleEditorUrl(articleId))
          }}
        >
          <ArrowLeft size={18} aria-hidden="true" />
          <span>返回编辑</span>
        </Button>

        <div className="mg-header-center">
          <h1 className="mg-header-title">AI 生成</h1>
          {busy && <Loader2 size={15} className="mg-spin mg-header-spinner" aria-label="生成中" />}
        </div>

        <div className="mg-header-right">
          {busy && (
            <Button variant="plain" className="mg-stop-btn" onClick={handleStop}>
              <Square size={12} aria-hidden="true" />
              <span>停止</span>
            </Button>
          )}
        </div>
      </header>

      <nav className="mg-tabs" role="tablist" aria-label="AI 生成工作台标签">
        <Button
          variant="plain"
          role="tab"
          className="mg-tab"
          aria-selected={tab === "setup"}
          onClick={() => setTab("setup")}
        >
          <Settings2 size={15} aria-hidden="true" />
          <span>生成设置</span>
        </Button>
        <Button
          variant="plain"
          role="tab"
          className="mg-tab"
          aria-selected={tab === "draft"}
          onClick={() => setTab("draft")}
        >
          <FileText size={15} aria-hidden="true" />
          <span>正文阅读</span>
        </Button>
        <Button
          variant="plain"
          role="tab"
          className="mg-tab"
          aria-selected={tab === "trace"}
          onClick={() => setTab("trace")}
        >
          <Activity size={15} aria-hidden="true" />
          <span>生成轨迹</span>
        </Button>
        <Button
          variant="plain"
          role="tab"
          className="mg-tab"
          aria-selected={tab === "candidates"}
          onClick={() => setTab("candidates")}
        >
          <Layers size={15} aria-hidden="true" />
          <span>候选({rows.length})</span>
        </Button>
      </nav>

      {error && (
        <div className="mg-alert" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <main className="mg-main">
        {loading ? (
          <div className="mg-empty-box" role="status">
            <Loader2 size={24} className="mg-spin" aria-hidden="true" />
            <p>正在加载写作任务与候选稿…</p>
          </div>
        ) : tab === "setup" ? (
          <section className="mg-setup" aria-label="生成设置">
            <div className="mg-card">
              <div className="mg-field-title">调研方式</div>
              <div className="mg-seg-2" role="group" aria-label="调研方式">
                {([
                  [true, "Agent 联网调研"],
                  [false, "直接写作（不联网）"],
                ] as const).map(([enabled, label]) => (
                  <Button
                    key={String(enabled)}
                    variant="plain"
                    className="mg-seg-btn"
                    aria-pressed={writingAgent === enabled}
                    onClick={() => setWritingAgent(enabled)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="mg-card">
              <div className="mg-field-title">生成平台</div>
              <div className="mg-seg-3" role="group" aria-label="生成平台">
                {([
                  ["wechat", "公众号母稿"],
                  ["both", "双平台"],
                  ["toutiao", "今日头条"],
                ] as const).map(([target, label]) => (
                  <Button
                    key={target}
                    variant="plain"
                    className="mg-seg-btn"
                    aria-pressed={platform === target}
                    onClick={() => setPlatform(target)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="mg-card">
              <div className="mg-field-title">文章形式</div>
              <div className="mg-seg-2" role="group" aria-label="文章形式">
                {([
                  ["standard", "正常图文"],
                  ["image_story", "多图少字"],
                ] as const).map(([value, label]) => (
                  <Button
                    key={value}
                    variant="plain"
                    className="mg-seg-btn"
                    aria-pressed={writingMode === value}
                    onClick={() => {
                      setWritingMode(value)
                      setImageCount(value === "image_story" ? 6 : 3)
                      if (value === "image_story" && imageMode === "none") setImageMode("web")
                    }}
                  >
                    {label}
                  </Button>
                ))}
              </div>

              <div className="mg-field-title mg-field-title--spaced">候选数量</div>
              <div className="mg-seg-3" role="group" aria-label="候选数量">
                {[1, 2, 3].map(value => (
                  <Button
                    key={value}
                    variant="plain"
                    className="mg-seg-btn"
                    aria-pressed={count === value}
                    onClick={() => setCount(value)}
                  >
                    {value} 篇
                  </Button>
                ))}
              </div>
            </div>

            <div className="mg-card">
              <div className="mg-field-title">写作视角</div>
              <div className="mg-preset-grid" role="group" aria-label="写作视角">
                <Button
                  variant="plain"
                  className="mg-preset-card"
                  aria-pressed={explorationPreset === "auto"}
                  onClick={() => setExplorationPreset("auto")}
                >
                  <strong>自动多视角</strong>
                  <span>多篇候选自动分配不同切入点</span>
                </Button>
                {EXPLORATION_PRESETS.map(item => (
                  <Button
                    key={item.id}
                    variant="plain"
                    className="mg-preset-card"
                    aria-pressed={explorationPreset === item.id}
                    onClick={() => setExplorationPreset(item.id)}
                  >
                    <strong>{item.label}</strong>
                    <span>{item.tagline}</span>
                  </Button>
                ))}
              </div>
            </div>

            <div className="mg-card">
              <div className="mg-field-title">正文配图</div>
              <div className="mg-image-modes" role="group" aria-label="正文配图">
                {([
                  ["web", "只用真实图片"],
                  ["generate", "真实优先，允许 AI 补图"],
                  ...(writingMode === "standard" ? ([["none", "不配图"]] as const) : []),
                ] as const).map(([value, label]) => (
                  <Button
                    key={value}
                    variant="plain"
                    className="mg-seg-btn"
                    aria-pressed={imageMode === value}
                    onClick={() => setImageMode(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>

              {imageMode !== "none" && (
                <>
                  <div className="mg-field-title mg-field-title--spaced">目标图片数</div>
                  <div className="mg-count-chips" role="group" aria-label="目标图片数">
                    {[2, 3, 4, 5, 6, 7, 8].map(num => (
                      <Button
                        key={num}
                        variant="plain"
                        className="mg-chip-btn"
                        aria-pressed={imageCount === num}
                        onClick={() => setImageCount(num)}
                      >
                        {num} 张
                      </Button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {writingAgent && (
              <div className="mg-card">
                <Button
                  variant="plain"
                  className="mg-collapse-btn"
                  aria-expanded={toolsExpanded}
                  onClick={() => setToolsExpanded(prev => !prev)}
                >
                  <span>高级 Agent 工具（按需开启）</span>
                  <ChevronDown
                    size={16}
                    className={toolsExpanded ? "mg-chevron-open" : ""}
                    aria-hidden="true"
                  />
                </Button>

                {toolsExpanded && (
                  <div className="mg-toggle-list">
                    <Checkbox
                      className="mg-toggle-row"
                      checked={browserTools}
                      onCheckedChange={setBrowserTools}
                    >
                      浏览器操控与多模态视觉看图
                    </Checkbox>
                    <Checkbox
                      className="mg-toggle-row"
                      checked={terminalTools}
                      onCheckedChange={setTerminalTools}
                    >
                      离线终端整理数据
                    </Checkbox>
                  </div>
                )}
              </div>
            )}

            <div className={`mg-materials-hint${missingMaterialsInDirectMode ? " is-warn" : ""}`}>
              <p>当前素材：{materialsLen.toLocaleString("zh-CN")} 字</p>
              {missingMaterialsInDirectMode ? (
                <span>直接写作模式不联网调研，请先返回编辑页补充素材后再开始生成。</span>
              ) : (
                <span>
                  {writingAgent
                    ? "Agent 模式将自动检索公开网页、拟定提纲、成稿并审稿精修。"
                    : "直接写作模式将基于当前任务与素材直接成稿。"}
                </span>
              )}
            </div>
          </section>
        ) : tab === "draft" ? (
          <section className="mg-draft-section" aria-label="正文阅读">
            {active ? (
              <article className="mg-reading-card">
                <header className="mg-reading-head">
                  <div className="mg-reading-badges">
                    <span className="mg-badge-label">{active.label}</span>
                    {active.explorationPreset && (
                      <span className="mg-badge-preset">
                        {getExplorationPreset(active.explorationPreset)?.shortLabel ||
                          getExplorationPreset(active.explorationPreset)?.label}
                      </span>
                    )}
                    <span className="mg-badge-status" data-status={active.status}>
                      {STATUS_LABELS[active.status]}
                    </span>
                  </div>
                  <span className="mg-reading-count">
                    {active.content.length.toLocaleString("zh-CN")} 字
                  </span>
                </header>

                {active.qualityReport && (
                  <div className="mg-quality-card" aria-label="四维质量评估">
                    <div className="mg-quality-head">
                      <span className="mg-quality-score">
                        质量 {active.qualityReport.overall} 分
                      </span>
                      <span className="mg-quality-verdict">{active.qualityReport.verdict}</span>
                    </div>
                    <div className="mg-quality-grid">
                      <span>说人话 <b>{active.qualityReport.humanVoice}</b></span>
                      <span>开头抓力 <b>{active.qualityReport.openingHook}</b></span>
                      <span>观点锐度 <b>{active.qualityReport.insightSharpness}</b></span>
                      <span>事实扎实 <b>{active.qualityReport.factGrounding}</b></span>
                    </div>
                    {active.qualityReport.aiClicheCount > 0 && (
                      <div className="mg-quality-cliche">
                        套话提示：{active.qualityReport.aiClicheCount} 处
                      </div>
                    )}
                  </div>
                )}

                {active.message && active.message !== "生成完成" && (
                  <div
                    className={
                      active.status === "interrupted" ? "mg-inline-alert" : "mg-inline-status"
                    }
                  >
                    <span>{active.message}</span>
                    {(active.status === "interrupted" || active.status === "queued") && (
                      <Button
                        variant="plain"
                        className="mg-inline-retry"
                        disabled={busy || applying}
                        onClick={() => {
                          stoppedRef.current = false
                          void runCandidate(active)
                        }}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                        <span>{active.content ? "继续生成" : "重试生成"}</span>
                      </Button>
                    )}
                  </div>
                )}

                {active.imageMessage && (
                  <div className="mg-inline-status">{active.imageMessage}</div>
                )}

                {active.content ? (
                  <DraftReadingContent content={active.content} label={`${active.label}正文`} />
                ) : (
                  <div className="mg-empty-box">
                    {active.status === "generating" ? (
                      <>
                        <Loader2 size={24} className="mg-spin" aria-hidden="true" />
                        <p>正在生成正文…</p>
                      </>
                    ) : (
                      <>
                        <FileText size={28} aria-hidden="true" />
                        <p>等待正文输出</p>
                      </>
                    )}
                  </div>
                )}

                {Boolean(active.images?.length) && (
                  <Collapse
                    className="mg-evidence"
                    label={`本篇配图 ${active.images?.length || 0} 张 · 查看出处`}
                  >
                    <div className="mg-evidence-body">
                      <SourceList
                        sources={(active.images || []).map(image => ({
                          title: `${image.source === "web" ? "真实来源" : "AI 生成示意图"} · ${image.alt}`,
                          url: image.sourceUrl,
                        }))}
                      />
                    </div>
                  </Collapse>
                )}

                {Boolean(active.researchSources?.length) && (
                  <Collapse
                    className="mg-evidence"
                    label={`参考来源 ${active.researchSources?.length || 0} 篇 · 展开查看`}
                  >
                    <div className="mg-evidence-body">
                      <SourceList sources={active.researchSources || []} />
                    </div>
                  </Collapse>
                )}
              </article>
            ) : (
              <div className="mg-empty-box">
                <Sparkles size={28} aria-hidden="true" />
                <p>还没有候选稿</p>
                <span>先在「生成设置」选择偏好并开始生成。</span>
                <Button
                  variant="plain"
                  className="mg-jump-btn"
                  onClick={() => setTab("setup")}
                >
                  前往生成设置
                </Button>
              </div>
            )}
          </section>
        ) : tab === "trace" ? (
          <section className="mg-trace-section" aria-label="生成轨迹">
            {active ? (
              <div className="mg-trace-card">
                <CandidateTrajectory key={active.id} candidate={active} now={now} />
              </div>
            ) : (
              <div className="mg-empty-box">
                <Activity size={28} aria-hidden="true" />
                <p>暂无生成轨迹</p>
                <span>开始生成后可在这里实时查看 Agent 调研与写作步骤。</span>
              </div>
            )}
          </section>
        ) : (
          <section className="mg-candidates-section" aria-label="候选稿列表">
            <div className="mg-candidates-head">
              <span>共 {rows.length} 篇候选稿</span>
              <Button
                variant="plain"
                className="mg-refresh-btn"
                disabled={busy}
                onClick={() => void reloadCandidates()}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span>刷新</span>
              </Button>
            </div>

            {rows.length === 0 ? (
              <div className="mg-empty-box">
                <Layers size={28} aria-hidden="true" />
                <p>还没有候选稿</p>
                <span>在「生成设置」中发起生成，候选稿会保存在这里。</span>
              </div>
            ) : (
              <div className="mg-candidate-list">
                {rows.map(row => {
                  const extractedTitle =
                    row.content.match(/^#\s+(.+)$/m)?.[1] ||
                    (row.platform === "wechat" ? "公众号母稿" : "今日头条版本")
                  return (
                    <Button
                      key={row.id}
                      variant="plain"
                      className="mg-candidate-card"
                      aria-current={row.id === activeId ? "true" : undefined}
                      onClick={() => {
                        setActiveId(row.id)
                        setTab("draft")
                      }}
                    >
                      <div className="mg-candidate-top">
                        <span className="mg-candidate-label">{row.label}</span>
                        <span className="mg-badge-status" data-status={row.status}>
                          {STATUS_LABELS[row.status]}
                        </span>
                      </div>
                      <strong className="mg-candidate-title">{extractedTitle}</strong>
                      <div className="mg-candidate-meta">
                        <span>{row.content.length.toLocaleString("zh-CN")} 字</span>
                        {row.qualityReport && (
                          <span className="mg-candidate-score">
                            质量 {row.qualityReport.overall} 分
                          </span>
                        )}
                      </div>
                    </Button>
                  )
                })}
              </div>
            )}
          </section>
        )}
      </main>

      {tab === "setup" && (
        <footer className="mg-bottom-single">
          <Button
            variant="plain"
            className="mg-btn-primary mg-btn-full"
            disabled={busy || loading || applying || missingMaterialsInDirectMode}
            onClick={() => void handleStart()}
          >
            {busy ? (
              <Loader2 size={18} className="mg-spin" aria-hidden="true" />
            ) : (
              <Zap size={18} aria-hidden="true" />
            )}
            <span>{busy ? "正在生成中…" : "开始生成"}</span>
          </Button>
        </footer>
      )}

      {tab === "draft" && active && (
        <footer className="mg-bottom-dual">
          <Button
            variant="plain"
            className="mg-btn-secondary"
            disabled={!active.content}
            onClick={() => void handleCopy(active.content)}
          >
            <Copy size={16} aria-hidden="true" />
            <span>复制全文</span>
          </Button>

          <Button
            variant="plain"
            className="mg-btn-primary"
            disabled={active.status !== "complete" || applying || !isPairReady(active)}
            onClick={() => void handleApply(active)}
          >
            {applying ? (
              <Loader2 size={16} className="mg-spin" aria-hidden="true" />
            ) : (
              <Check size={17} aria-hidden="true" />
            )}
            <span>{applying ? "写入中…" : "选用并写入正文"}</span>
          </Button>
        </footer>
      )}
    </div>
  )
}
