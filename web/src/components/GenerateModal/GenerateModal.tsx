import { Checkbox, Collapse, Select } from "../FormControls/FormControls"
import Button from "../Button/Button"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Activity, AlertCircle, CheckCircle, Copy, FileText, Layers, Loader2, RefreshCw, Settings2, Sparkles, Square, X, Zap } from "lucide-react"
import {
  createGenerationCandidates, extractErrorMessage, fetchGenerationCandidates,
  streamGenerationCandidate,
} from "../../utils/apiHelpers"
import { bucketCharLength, classifyErrorCategory, trackEvent } from "../../utils/analytics"
import type { ArticleImageMode, ArticleWritingMode, CandidatePlatform, CandidateTarget, GenerationCandidate } from "../../../shared/generationCandidate"
import { EXPLORATION_PRESETS, getExplorationPreset, type ExplorationPresetChoice } from "../../../shared/writingExploration"
import MarkdownIt from "markdown-it"
import { sanitizeHtml } from "../../utils/sanitizeHtml"
import SourceList from "./SourceList"
import CandidateTrajectory from "./CandidateTrajectory"
import "./GenerateModal.css"

interface Props {
  articleId: string
  task: string
  materials: string
  sourceArticle?: string
  aiConfig: Record<string, unknown>
  initialPlatform?: CandidatePlatform
  initialPreset?: ExplorationPresetChoice
  onGenerationDone?: () => void
  onComplete: (article: string, articleToutiao: string, platforms: "both" | "wechat" | "toutiao", candidateId?: string) => void | Promise<void>
  onClose: () => void
}

const markdown = new MarkdownIt({ html: false })
const STATUS = { queued: "排队中", generating: "生成中", complete: "已完成", interrupted: "已中断" }

function DraftPreview({ content, label }: { content: string; label: string }) {
  const html = useMemo(() => sanitizeHtml(markdown.render(content)), [content])
  return <div className="gc-paper" aria-label={label} dangerouslySetInnerHTML={{ __html: html }} />
}

export default function GenerateModal({ articleId, task, materials, sourceArticle = "", aiConfig, initialPlatform = "wechat", initialPreset = "auto", onGenerationDone, onComplete, onClose }: Props) {
  const [platform, setPlatform] = useState<CandidateTarget>(initialPlatform)
  const [count, setCount] = useState(1)
  const [writingAgent, setWritingAgent] = useState(true)
  const [explorationPreset, setExplorationPreset] = useState<ExplorationPresetChoice>(initialPreset)
  const [writingMode, setWritingMode] = useState<ArticleWritingMode>("standard")
  const [imageMode, setImageMode] = useState<ArticleImageMode>("web")
  const [imageCount, setImageCount] = useState(3)
  const [browserTools, setBrowserTools] = useState(false)
  const [terminalTools, setTerminalTools] = useState(false)
  const [rows, setRows] = useState<GenerationCandidate[]>([])
  const [activeId, setActiveId] = useState("")
  const [view, setView] = useState<"setup" | "draft" | "trace" | "compare">("setup")
  const comparing = view === "compare"
  const [creating, setCreating] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const controllers = useRef(new Map<string, AbortController>())
  const stopped = useRef(false)
  const starting = useRef(false)
  const mounted = useRef(true)
  const [now, setNow] = useState(() => Date.now())
  const active = rows.find(row => row.id === activeId)
  const busy = creating || rows.some(row => row.status === "generating")

  const update = (id: string, patch: Partial<GenerationCandidate>) => {
    if (mounted.current) setRows(previous => previous.map(row => row.id === id ? { ...row, ...patch } : row))
  }
  const reload = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const candidates = await fetchGenerationCandidates(articleId)
      if (!mounted.current) return
      setRows(candidates)
      if (!candidates.length) setView("setup")
      setActiveId(previous => candidates.some(row => row.id === previous) ? previous : candidates[0]?.id || "")
    } catch (cause) {
      if (mounted.current) setError(extractErrorMessage(cause))
    } finally { if (mounted.current) setLoading(false) }
  }, [articleId])
  useEffect(() => {
    mounted.current = true
    void reload()
    const running = controllers.current
    return () => {
      mounted.current = false
      stopped.current = true
      running.forEach(controller => controller.abort())
    }
  }, [reload])
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [busy])
  useEffect(() => {
    if (!busy || creating) return
    // A dialog reopened during cancellation may see the server's last active checkpoint.
    const timer = setInterval(() => {
      if (controllers.current.size) return
      void fetchGenerationCandidates(articleId).then(candidates => {
        if (mounted.current) setRows(candidates)
      }).catch(() => {})
    }, 3000)
    return () => clearInterval(timer)
  }, [articleId, busy, creating])

  const run = async (candidate: GenerationCandidate): Promise<GenerationCandidate | null> => {
    if (controllers.current.has(candidate.id)) return null
    const controller = new AbortController()
    let completed: GenerationCandidate | null = null
    const startedAt = Date.now()
    controllers.current.set(candidate.id, controller)
    update(candidate.id, { status: "generating", finishedAt: undefined, message: "等待模型输出" })
    try {
      await streamGenerationCandidate(articleId, candidate.id, aiConfig, controller.signal, event => {
        if (event.candidate) {
          update(candidate.id, event.candidate)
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
            onGenerationDone?.()
          }
        }
        if (event.event === "chunk" && event.text && mounted.current) {
          setRows(previous => previous.map(row => row.id === candidate.id
            ? { ...row, content: row.content + event.text, firstChunkAt: row.firstChunkAt || new Date().toISOString(), message: "正在写作" } : row))
        }
        if (event.step && mounted.current) {
          const step = event.step
          setRows(previous => previous.map(row => {
            if (row.id !== candidate.id) return row
            const trace = row.trace || []
            return { ...row, trace: trace.some(item => item.id === step.id)
              ? trace.map(item => item.id === step.id ? step : item) : [...trace.slice(-39), step] }
          }))
        }
        if (event.event === "status" && event.message) update(candidate.id, { message: event.message })
        if (event.event === "error") {
          trackEvent("article_generate_failed", {
            platform: candidate.platform,
            writingAgent,
            errorCategory: classifyErrorCategory(event.message || ""),
          })
          update(candidate.id, { status: "interrupted", message: event.message || "生成中断" })
        }
      })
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
      if (mounted.current) setRows(previous => previous.map(row => row.id === candidate.id ? {
        ...row, status: "interrupted", finishedAt, message,
        trace: row.trace?.map(step => step.status === "running" ? { ...step, status: "interrupted" } : step),
      } : row))
    } finally { controllers.current.delete(candidate.id) }
    return completed
  }

  const start = async () => {
    if (starting.current || busy || loading) return
    starting.current = true
    stopped.current = false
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
        materialsLengthBucket: bucketCharLength(materials.trim().length),
      })
      const created = await createGenerationCandidates(articleId, {
        task, materials, sourceArticle, platform, count, selectedRagContext: "", referenceArticleIds: [], writingAgent,
        writingMode, imageMode, imageCount,
        browserTools: writingAgent ? browserTools : false,
        terminalTools: writingAgent ? terminalTools : false,
        explorationPreset,
      })
      if (stopped.current || !mounted.current) return
      setRows(previous => [...created, ...previous])
      setActiveId(created[0].id)
      setView("draft")
      await Promise.all(created.map(candidate => run(candidate)))
    } catch (cause) { if (mounted.current) setError(extractErrorMessage(cause)) }
    finally {
      starting.current = false
      if (mounted.current) setCreating(false)
    }
  }
  const stop = () => {
    stopped.current = true
    controllers.current.forEach(controller => controller.abort())
  }
  const close = () => { stop(); onClose() }
  const apply = async (candidate: GenerationCandidate) => {
    if (candidate.status !== "complete" || applying) return
    setApplying(true)
    setError("")
    try {
      const pair = candidate.pairId ? rows.find(row => row.pairId === candidate.pairId && row.id !== candidate.id) : undefined
      if (candidate.pairId && pair?.status === "complete") {
        const wechat = candidate.platform === "wechat" ? candidate : pair
        const toutiao = candidate.platform === "toutiao" ? candidate : pair
        await onComplete(wechat.content, toutiao.content, "both", wechat.id)
      } else {
        await onComplete(candidate.platform === "wechat" ? candidate.content : "", candidate.platform === "toutiao" ? candidate.content : "", candidate.platform, candidate.id)
      }
      trackEvent("article_candidate_applied", {
        platform: candidate.pairId ? "both" : candidate.platform,
        writingMode: candidate.writingMode || writingMode,
        qualityScore: candidate.qualityReport?.overall,
      })
      stop()
      onClose()
    } catch (cause) { setError(extractErrorMessage(cause, "选用失败，候选稿仍保留")) }
    finally { if (mounted.current) setApplying(false) }
  }
  const copy = async (content: string) => {
    try { await navigator.clipboard.writeText(content) }
    catch { setError("复制失败，请选中正文后手动复制") }
  }
  const completeCount = rows.filter(row => row.status === "complete").length
  const shown = comparing ? rows.filter(row => row.batchId === active?.batchId) : active ? [active] : []
  const pairReady = (row: GenerationCandidate) => !row.pairId || rows.some(item =>
    item.pairId === row.pairId && item.id !== row.id && item.status === "complete")
  return <div className="gc-overlay">
    <section className="gc-modal" role="dialog" aria-modal="true" aria-label="生成候选稿">
      <header className="gc-header">
        <div className="gc-heading">
          <span className="gc-mark" aria-hidden="true"><Sparkles size={20} /></span>
          <div><h2>生成候选稿</h2><p>写作工作台 <span aria-hidden="true">/</span> <span className="gc-completed">{completeCount} 篇已完成</span></p></div>
        </div>
        <div className="gc-header-actions">
          {busy && <Button className="gc-stop" onClick={stop}><Square size={12} />停止生成</Button>}
          <Button className="gc-icon" onClick={close} title="关闭并保留候选稿" aria-label="关闭生成窗口"><X size={18} /></Button>
        </div>
      </header>
      {error && <div className="gc-alert" role="alert"><AlertCircle size={16} />{error}</div>}
      <div className="gc-workspace">
        <nav className="gc-list" aria-label="候选稿列表">
          <div className="gc-list-head"><span>候选稿 <small>{rows.length}</small></span>
            <Button className="gc-icon gc-refresh" disabled={loading || busy} onClick={() => void reload()} aria-label="刷新候选稿" title="刷新候选稿"><RefreshCw size={13} /></Button>
          </div>
          {rows.map(row => <Button variant="plain" key={row.id} className="gc-row" aria-current={row.id === activeId ? "true" : undefined} onClick={() => { setActiveId(row.id); setView("draft") }}>
            <span className="gc-row-kicker">{row.label}</span>
            <strong>{row.content.match(/^#\s+(.+)$/m)?.[1] || (row.platform === "wechat" ? "公众号稿" : "今日头条稿")}</strong>
            <span className="gc-row-meta">
              <i data-status={row.status} />{STATUS[row.status]}
              <span aria-hidden="true">·</span>{row.content.length} 字
              {row.qualityReport && <><span aria-hidden="true">·</span><span className="gc-row-score">{row.qualityReport.overall}分</span></>}
            </span>
          </Button>)}
        </nav>
        <main className="gc-main">
          <div className="gc-main-head">
            <div className="gc-view-switch" role="group" aria-label="候选稿视图">
              <Button variant="plain" className="gc-view" aria-pressed={view === "setup"} onClick={() => setView("setup")}><Settings2 size={15} />生成设置</Button>
              <Button variant="plain" className="gc-view" aria-pressed={view === "draft"} onClick={() => setView("draft")}><FileText size={15} />正文</Button>
              <Button variant="plain" className="gc-view" aria-pressed={view === "trace"} onClick={() => setView("trace")}><Activity size={15} />生成轨迹</Button>
              <Button variant="plain" className="gc-view" aria-pressed={comparing} onClick={() => setView("compare")}><Layers size={15} />对比全文</Button>
            </div>
            {busy && <span className="gc-live" role="status"><Loader2 size={14} className="gc-spin" />生成中</span>}
          </div>
          <div className={`gc-drafts${comparing ? " gc-drafts--compare" : ""}`}>
      {view === "setup" && <div className="gc-settings">
        <div className="gc-settings-head">
          <h3>本次生成设置</h3>
          <p>选好平台、形式和配图方式后开始生成，候选稿会保留在左侧。</p>
        </div>
        <div className="gc-settings-controls">
          <fieldset className="gc-choice">
            <legend>生成平台</legend>
            <div className="gc-segmented" role="group" aria-label="生成平台">
              {([["wechat", "公众号母稿"], ["both", "公众号 + 今日头条"], ["toutiao", "今日头条版本"]] as const).map(([target, label]) =>
                <Button variant="plain" key={target} aria-pressed={platform === target} onClick={() => setPlatform(target)}>{label}</Button>)}
            </div>
          </fieldset>
          <fieldset className="gc-choice">
            <legend>文章形式</legend>
            <div className="gc-segmented" role="group" aria-label="文章形式">
              {([["standard", "正常图文"], ["image_story", "多图少字"]] as const).map(([value, label]) =>
                <Button variant="plain" key={value} aria-pressed={writingMode === value} onClick={() => {
                  setWritingMode(value)
                  setImageCount(value === "image_story" ? 6 : 3)
                  if (value === "image_story" && imageMode === "none") setImageMode("web")
                }}>{label}</Button>)}
            </div>
          </fieldset>
          <fieldset className="gc-choice">
            <legend>调研方式</legend>
            <div className="gc-segmented" role="group" aria-label="调研方式">
              {([
                [true, "Agent 联网调研"],
                [false, "直接写作（不联网）"],
              ] as const).map(([enabled, label]) => (
                <Button
                  variant="plain"
                  key={String(enabled)}
                  aria-pressed={writingAgent === enabled}
                  onClick={() => setWritingAgent(enabled)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </fieldset>
          <fieldset className="gc-choice">
            <legend>候选数量</legend>
            <div className="gc-segmented gc-count-options" role="group" aria-label="候选数量">
              {[1, 2, 3].map(value => <Button variant="plain" key={value} aria-pressed={count === value} onClick={() => setCount(value)}>{value}</Button>)}
            </div>
          </fieldset>
        </div>
        <div className="gc-preset-block">
          <fieldset className="gc-choice">
            <legend>写作视角（探索更高质量切入点）</legend>
            <div className="gc-preset-grid" role="group" aria-label="写作视角">
              <Button
                variant="plain"
                className="gc-preset-btn"
                aria-pressed={explorationPreset === "auto"}
                onClick={() => setExplorationPreset("auto")}
              >
                <strong>自动多视角探索</strong>
                <span>生成 2–3 篇时自动分配不同切入点</span>
              </Button>
              {EXPLORATION_PRESETS.map(item => (
                <Button
                  variant="plain"
                  key={item.id}
                  className="gc-preset-btn"
                  aria-pressed={explorationPreset === item.id}
                  onClick={() => setExplorationPreset(item.id)}
                >
                  <strong>{item.label}</strong>
                  <span>{item.tagline}</span>
                </Button>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="gc-media-settings">
          <fieldset className="gc-choice">
            <legend>正文配图</legend>
            <Select label="正文配图方式" value={imageMode} onValueChange={value => setImageMode(value as ArticleImageMode)}
              options={[
                { value: "web", label: "只用真实图片" },
                { value: "generate", label: "真实优先，允许 AI 补图" },
                ...(writingMode === "standard" ? [{ value: "none", label: "不配图" }] : []),
              ]} />
          </fieldset>
          {imageMode !== "none" && <fieldset className="gc-choice">
            <legend>目标图片数</legend>
            <Select label="目标图片数" value={String(imageCount)} onValueChange={value => setImageCount(Number(value))}
              options={[2, 3, 4, 5, 6, 7, 8].map(value => ({ value: String(value), label: `${value} 张` }))} />
          </fieldset>}
          {writingAgent && (
            <div className="gc-tool-options">
              <Checkbox checked={browserTools} onCheckedChange={setBrowserTools}>浏览器操控与多模态视觉看图（按需开启）</Checkbox>
              <Checkbox checked={terminalTools} onCheckedChange={setTerminalTools}>离线终端整理数据（按需开启）</Checkbox>
            </div>
          )}
        </div>
        <div className="gc-settings-notes">
          <p>{writingAgent
            ? "Agent 模式将自动检索公开网页（自动脱敏政务/敏感词噪声并控制上下文长度）、拟定提纲、成稿并审稿精修。"
            : "直接写作模式不调用 Agent 联网调研写稿，正文完全基于当前任务与素材生成；如开启正文配图，仍会自动找真实图片或按需 AI 补图。"}</p>
          {!writingAgent && !materials.trim() && <p className="gc-alert">当前素材为空：关闭 Agent 联网调研时，请先在编辑页补充素材后再生成。</p>}
          <p>{imageMode === "none" ? "本次只生成正文。" : imageMode === "generate" ? "真实图片不足时将自动调用平台已配置的生图模型（通义万相 / 豆包 / 智谱 / SiliconFlow 等）补图，并在图注明示 AI 生成。" : "优先原始照片、官方图和真实截图。找不到合适图片时会提示缺图，不会自动生成。"}</p>
          {writingMode === "image_story" && <p>默认目标 6 张图，要求模型至少配 2 张；正文以 300–600 字为目标。缺图不会中断正文生成。</p>}
          <p>当前素材 {materials.trim().length.toLocaleString("zh-CN")} 字。</p>
        </div>
      </div>}
            {view === "trace" && active && <CandidateTrajectory key={active.id} candidate={active} now={now} />}
            {(view === "draft" || comparing) && shown.map(row => <article className="gc-draft" key={row.id}>
              <div className="gc-reading">
                <header className="gc-reading-head">
                  <span>
                    {row.label}
                    {row.explorationPreset && !row.label.includes(getExplorationPreset(row.explorationPreset)?.shortLabel || "") && (
                      <span className="gc-reading-preset">{getExplorationPreset(row.explorationPreset)?.label}</span>
                    )}
                    <span className="gc-reading-state">{STATUS[row.status]}</span>
                  </span>
                  <Button className="gc-icon" title="复制正文" aria-label={`复制${row.label}`} disabled={!row.content} onClick={() => void copy(row.content)}><Copy size={15} /></Button>
                </header>
                {row.qualityReport && (
                  <div className="gc-quality-card" aria-label="四维质量评估">
                    <div className="gc-quality-head">
                      <span className="gc-quality-overall">质量 {row.qualityReport.overall}</span>
                      <span className="gc-quality-verdict">{row.qualityReport.verdict}</span>
                    </div>
                    <div className="gc-quality-dims">
                      <span>说人话 <b>{row.qualityReport.humanVoice}</b></span>
                      <span>开头抓力 <b>{row.qualityReport.openingHook}</b></span>
                      <span>观点锐度 <b>{row.qualityReport.insightSharpness}</b></span>
                      <span>事实扎实 <b>{row.qualityReport.factGrounding}</b></span>
                      {row.qualityReport.aiClicheCount > 0 && (
                        <span className="gc-quality-cliche" title={row.qualityReport.clichesFound.join("、")}>
                          套话 {row.qualityReport.aiClicheCount} 处
                        </span>
                      )}
                    </div>
                  </div>
                )}
                {row.message && row.message !== "生成完成" && <p className={row.status === "interrupted" ? "gc-alert" : "gc-message"}>{row.message}</p>}
                {row.imageMessage && <p className="gc-message">{row.imageMessage}</p>}
                {row.content ? <DraftPreview content={row.content} label={`${row.label}正文`} /> : <div className="gc-empty"><FileText size={28} /><span>等待正文输出</span></div>}
                {!!row.images?.length && <Collapse className="gc-evidence" label={`本篇配图 ${row.images.length} 张 · 查看出处`}>
                  <SourceList sources={row.images.map(image => ({ title: `${image.source === "web" ? "真实来源" : "AI 生成示意图"} · ${image.alt}`, url: image.sourceUrl }))} />
                </Collapse>}
                {Boolean(row.researchSources?.length || row.referenceArticleIds?.length) && (
                  <Collapse className="gc-evidence" label={<>本次参考了 {row.referenceArticleIds?.length || 0} 篇历史文章，读了 {row.researchSources?.filter(source => source.scope !== "background").length || 0} 个主体来源{row.researchSources?.some(source => source.scope === "background") ? `，${row.researchSources.filter(source => source.scope === "background").length} 篇背景资料` : ""}</>}>
                    {!!row.researchSources?.length && <SourceList sources={row.researchSources} />}
                  </Collapse>
                )}
              </div>
              {comparing && <footer className="gc-dock">
                {(row.status === "interrupted" || row.status === "queued") && <Button disabled={busy || applying} onClick={() => { stopped.current = false; void run(row) }}><RefreshCw size={14} />{row.content ? "继续生成" : "重试生成"}</Button>}
                <Button variant="primary" disabled={row.status !== "complete" || applying || !pairReady(row)} onClick={() => void apply(row)}>
                  {row.pairId ? "选用并编辑这一组" : "选用并编辑"}
                </Button>
              </footer>}
            </article>)}
            {view !== "setup" && !active && <div className="gc-empty"><FileText size={30} /><strong>{loading ? "读取中" : "还没有候选稿"}</strong><span>生成后可在这里阅读、比较和查看执行轨迹。</span></div>}
          </div>
          {view === "setup" && <footer className="gc-dock">
            <span className="gc-dock-note">{busy ? "当前候选稿正在生成，可先调整下一批设置" : !writingAgent && !materials.trim() ? "直接写作模式需要先填写素材" : "新候选稿会保留已有正文"}</span>
            <Button variant="primary" disabled={busy || loading || applying || (!writingAgent && !materials.trim())} onClick={() => void start()}>
              <Zap size={14} />{platform === "both" ? "生成双平台版本" : `生成${platform === "wechat" ? "公众号母稿" : "今日头条版本"}`}
            </Button>
          </footer>}
          {view !== "setup" && !comparing && active && <footer className="gc-dock">
            <span className="gc-dock-note">{active.status === "complete" ? active.message : active.label}</span>
            {(active.status === "interrupted" || active.status === "queued") &&
              <Button disabled={busy || applying} onClick={() => { stopped.current = false; void run(active) }}>
                <RefreshCw size={14} />{active.content ? "继续生成" : "重试生成"}
              </Button>}
            {view === "trace" && active.status === "complete" ? <Button onClick={() => setView("draft")}><FileText size={14} />查看正文</Button> :
              <Button variant="primary" disabled={active.status !== "complete" || applying || !pairReady(active)} onClick={() => void apply(active)}>
                <CheckCircle size={14} />{applying ? "保存中" : active.pairId ? "选用并编辑这一组" : "选用并编辑"}
              </Button>}
          </footer>}
        </main>
      </div>
    </section>
  </div>
}
