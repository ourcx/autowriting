import { useState } from "react"
import {
  CheckCircle2,
  Download,
  Eye,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react"
import Button from "../Button/Button"
import { Textarea } from "../FormControls/FormControls"
import { toast } from "../Toast/Toast"
import {
  craftArticleVisual,
  extractErrorMessage,
  type VisualCraftKind,
  type VisualCraftResult,
} from "../../utils/apiHelpers"
import { loadAIConfig } from "../../utils/aiConfig"
import "./VisualCraftModal.css"

interface VisualCraftModalProps {
  articleId: string
  title: string
  markdown: string
  accentColor: string
  onInsertImage?: (markdownBlock: string) => void
  onClose: () => void
}

const VISUAL_KINDS: ReadonlyArray<{ id: VisualCraftKind; label: string; hint: string }> = [
  { id: "infographic", label: "刊物信息图", hint: "核心观点 + 数据拆解全景卡片" },
  { id: "architecture", label: "架构 / 流程图", hint: "系统层级、数据流与模块关系" },
  { id: "comparison", label: "方案对比卡", hint: "左右双栏维度对照与结论高亮" },
  { id: "timeline", label: "演进时间轴", hint: "版本节点、关键里程碑与演进" },
  { id: "data_card", label: "核心数据卡", hint: "3–4 项关键大字指标与柱状对比" },
]

export default function VisualCraftModal({
  articleId,
  title,
  markdown,
  accentColor,
  onInsertImage,
  onClose,
}: VisualCraftModalProps) {
  const [kind, setKind] = useState<VisualCraftKind>("infographic")
  const [brief, setBrief] = useState(() =>
    title
      ? `围绕《${title}》提炼一张适合微信公众号手机端阅读的刊物级信息图，突出最关键的 3 个核心对比或数字。`
      : "根据当前文章内容提炼一张清晰的刊物级信息图，突出核心结构与关键事实。",
  )
  const [generating, setGenerating] = useState(false)
  const [result, setResult] = useState<VisualCraftResult | null>(null)
  const [error, setError] = useState("")

  const handleGenerate = async () => {
    const cleanBrief = brief.trim()
    if (cleanBrief.length < 4) {
      toast.warn("请先填写制图需求（至少 4 个字）")
      return
    }
    setGenerating(true)
    setError("")
    try {
      const data = await craftArticleVisual(articleId || "draft", {
        title,
        brief: cleanBrief,
        articleExcerpt: markdown.slice(0, 6000),
        kind,
        accentColor,
        aiConfig: loadAIConfig() as unknown as Record<string, unknown>,
      })
      setResult(data)
      toast.success(
        data.repaired
          ? `信息图已生成并通过视觉自检自动修复（${data.critique.score} 分）`
          : `信息图已生成${data.critique.visionChecked ? `（视觉自检 ${data.critique.score} 分）` : ""}`,
      )
    } catch (err) {
      const msg = extractErrorMessage(err, "信息图生成失败，请检查模型配置后重试")
      setError(msg)
      toast.error(msg)
    } finally {
      setGenerating(false)
    }
  }

  const handleInsert = () => {
    if (!result || !onInsertImage) return
    const safeAlt = result.alt.replace(/[[\]\r\n]/g, " ").trim()
    onInsertImage(`\n\n![${safeAlt}](${result.url})\n\n`)
    toast.success("已插入正文并同步至图片库")
    onClose()
  }

  return (
    <div
      className="vcm-backdrop"
      role="presentation"
      onClick={e => {
        if (e.target === e.currentTarget && !generating) onClose()
      }}
    >
      <section className="vcm-modal" role="dialog" aria-modal="true" aria-label="AI 定制信息图工坊">
        <header className="vcm-head">
          <div>
            <h2>AI 定制信息图工坊</h2>
            <p>DeepSeek V4.1 静态 HTML+SVG 制图 · 离线 2× 高清渲染 · 多模态视觉自检自动修复</p>
          </div>
          <Button
            variant="plain"
            className="vcm-close"
            disabled={generating}
            onClick={onClose}
            aria-label="关闭信息图工坊"
          >
            <X size={16} aria-hidden="true" />
          </Button>
        </header>

        <div className="vcm-body">
          <div className="vcm-controls">
            <div className="vcm-kind-grid" role="radiogroup" aria-label="信息图版式">
              {VISUAL_KINDS.map(item => (
                <Button
                  key={item.id}
                  variant="plain"
                  type="button"
                  aria-pressed={kind === item.id}
                  className={`vcm-kind-card${kind === item.id ? " is-active" : ""}`}
                  onClick={() => setKind(item.id)}
                  disabled={generating}
                >
                  <strong>{item.label}</strong>
                  <span>{item.hint}</span>
                </Button>
              ))}
            </div>

            <label className="vcm-field">
              <span className="vcm-field-label">
                制图说明与重点数据
                <small>自动附带当前文章正文摘录，严禁编造数据</small>
              </span>
              <Textarea
                rows={3}
                value={brief}
                maxLength={1500}
                disabled={generating}
                onChange={e => setBrief(e.target.value)}
                placeholder="例如：用左右对比卡展示旧单步 Agent 与 DeepSeek V4.1 并行工具 Harness 的耗时与能力差异…"
              />
            </label>

            {error && (
              <div className="vcm-error" role="alert">
                {error}
              </div>
            )}

            <div className="vcm-action-row">
              <span className="vcm-theme-chip">
                <i style={{ background: accentColor }} aria-hidden="true" />
                套用当前刊物主题色 {accentColor}
              </span>
              <Button
                variant="primary"
                disabled={generating}
                onClick={() => void handleGenerate()}
              >
                {generating ? (
                  <>
                    <Loader2 size={14} className="vcm-spin" aria-hidden="true" />
                    制图与视觉自检中…
                  </>
                ) : (
                  <>
                    {result ? <RefreshCw size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
                    {result ? "重新生成" : "生成并视觉自检"}
                  </>
                )}
              </Button>
            </div>
          </div>

          <div className="vcm-preview-pane">
            {generating ? (
              <div className="vcm-empty">
                <Loader2 size={24} className="vcm-spin" aria-hidden="true" />
                <strong>正在执行多模态制图闭环</strong>
                <span>生成刊物级 HTML+SVG → 离线 2× 渲染 → 视觉模型看图质检与自动修复（约 15–35 秒）</span>
              </div>
            ) : result ? (
              <div className="vcm-result">
                <div className="vcm-critique-bar">
                  <span className="vcm-score-badge">
                    <Eye size={13} aria-hidden="true" />
                    {result.critique.visionChecked ? `视觉自检 ${result.critique.score} 分` : "离线 2× 高清成图"}
                  </span>
                  {result.repaired && (
                    <span className="vcm-repaired-badge">
                      <CheckCircle2 size={12} aria-hidden="true" />
                      已自动修复排版缺陷（第 {result.rounds} 轮）
                    </span>
                  )}
                  <span className="vcm-dim-text">
                    {result.width} × {result.height}px · {result.model}
                  </span>
                </div>
                <p className="vcm-critique-summary">{result.critique.summary}</p>
                <div className="vcm-img-frame">
                  <img src={result.url} alt={result.alt} />
                </div>
                <div className="vcm-result-actions">
                  <a className="vcm-download-link" href={result.url} download={`${result.alt}.png`}>
                    <Download size={14} aria-hidden="true" />
                    下载 2× PNG
                  </a>
                  {onInsertImage && (
                    <Button variant="primary" onClick={handleInsert}>
                      <Plus size={14} aria-hidden="true" />
                      一键插入文章正文
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="vcm-empty">
                <Sparkles size={24} aria-hidden="true" />
                <strong>生成微信原生兼容的高清信息图</strong>
                <span>输出为 2× PNG 图片直入图库，彻底绕过微信公众号不支持复杂 SVG/CSS Grid 的限制。</span>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
