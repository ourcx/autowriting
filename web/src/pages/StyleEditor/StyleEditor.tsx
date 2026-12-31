import React, { useState, useEffect, useRef, useCallback, useMemo } from "react"
import {
  Plus,
  Trash2,
  Save,
  Copy,
  Check,
  Wand2,
  Loader2,
  X,
  Moon,
  Sun,
  Sparkles,
  Search,
} from "lucide-react"
import Button from "../../components/Button/Button"
import { Input, Textarea } from "../../components/FormControls/FormControls"
import { toast, showConfirm } from "../../components/Toast/Toast"
import WorkspaceLayout from "../../layouts/WorkspaceLayout"
import { generateArticleStyle, optimizeWechatCss, recommendArticleStyles, extractErrorMessage } from "../../utils/apiHelpers"
import { aiRequestConfig, loadAIConfig } from "../../utils/aiConfig"
import {
  type TemplateItem,
  fetchAllTemplates,
  saveCustomTemplate,
  deleteCustomTemplate,
  createNewTemplate,
  BUILTIN_TEMPLATES,
  PREVIEW_MARKDOWN,
  PREVIEW_COMPONENTS_MARKDOWN,
} from "../../utils/templateStore"
import { renderWechatMarkdown } from "../../utils/wechatMarkdown"
import { hydrateWechatDiagramsInContainer } from "../../utils/wechatDiagrams"
import { sanitizeHtml } from "../../utils/sanitizeHtml"
import {
  DEFAULT_WECHAT_TEMPLATE_ID,
  TEMPLATE_CATEGORIES,
  WECHAT_SEMANTIC_BASE_CSS,
  getTemplateCategory,
} from "../../../shared/defaultStyleTemplates"
import "./StyleEditor.css"

const AI_STYLE_TAGS = [
  "简约白底，墨绿点缀",
  "温暖阅读感，报纸专栏",
  "极简黑白，大字号",
  "商务正式，深蓝灰",
  "小清新，柔和绿意",
  "技术笔记，清爽代码块",
]

export default function StyleEditor() {
  const [templates, setTemplates] = useState<TemplateItem[]>([])
  const [selectedId, setSelectedId] = useState<string>(DEFAULT_WECHAT_TEMPLATE_ID)
  const [editName, setEditName] = useState("")
  const [editDesc, setEditDesc] = useState("")
  const [editColor, setEditColor] = useState("#065f46")
  const [editCss, setEditCss] = useState("")
  const [isDirty, setIsDirty] = useState(false)
  const [saved, setSaved] = useState(false)

  // AI 样式生成面板状态
  const [aiPanelOpen, setAiPanelOpen] = useState(false)
  const [aiPrompt, setAiPrompt] = useState("")
  const [aiGenerating, setAiGenerating] = useState(false)
  const [aiPreviewCss, setAiPreviewCss] = useState("")

  // 预览模式与宽度、微信深色模拟切换
  const [previewMode, setPreviewMode] = useState<"article" | "components">("article")
  const [previewViewport, setPreviewViewport] = useState<"mobile" | "wide">("mobile")
  const [previewDarkMode, setPreviewDarkMode] = useState(false)
  const [styleQuery, setStyleQuery] = useState("")
  const [recommending, setRecommending] = useState(false)
  const [optimizingCss, setOptimizingCss] = useState(false)
  const [ragRecs, setRagRecs] = useState<Array<{ id: string; name: string; reason: string }>>([])
  const [ragRecCount, setRagRecCount] = useState(0)

  const styleElRef = useRef<HTMLStyleElement | null>(null)
  const cssTextareaRef = useRef<HTMLTextAreaElement>(null)
  const previewContainerRef = useRef<HTMLDivElement>(null)

  const reloadTemplates = useCallback(() => {
    fetchAllTemplates().then(setTemplates).catch(() => {})
  }, [])

  useEffect(() => {
    reloadTemplates()
    window.addEventListener("wxtemplates-updated", reloadTemplates)
    return () => window.removeEventListener("wxtemplates-updated", reloadTemplates)
  }, [reloadTemplates])

  useEffect(() => {
    const t = templates.find(item => item.id === selectedId)
    if (!t) return
    setEditName(t.name)
    setEditDesc(t.desc)
    setEditColor(t.accentColor)
    setEditCss(t.css)
    setIsDirty(false)
    setAiPreviewCss("")
  }, [selectedId, templates])

  // 实时把 CSS 注入预览区
  useEffect(() => {
    const id = "se-template-style"
    if (!styleElRef.current) {
      let el = document.getElementById(id) as HTMLStyleElement | null
      if (!el) {
        el = document.createElement("style")
        el.id = id
        document.head.appendChild(el)
      }
      styleElRef.current = el
    }
    styleElRef.current.textContent = `${WECHAT_SEMANTIC_BASE_CSS}\n${aiPreviewCss || editCss}`
    return () => {
      if (styleElRef.current) styleElRef.current.textContent = ""
    }
  }, [editCss, aiPreviewCss])

  const isBuiltin = BUILTIN_TEMPLATES.some(t => t.id === selectedId)
  const selectedTemplate = templates.find(t => t.id === selectedId)

  const previewHtml = useMemo(
    () => renderWechatMarkdown(previewMode === "article" ? PREVIEW_MARKDOWN : PREVIEW_COMPONENTS_MARKDOWN, undefined, selectedId),
    [previewMode, selectedId],
  )

  useEffect(() => {
    if (!previewContainerRef.current) return
    void hydrateWechatDiagramsInContainer(previewContainerRef.current, editColor || "#065f46")
  }, [previewHtml, editColor])

  // 保存样式（自定义模板直接保存，内置模板另存为自定义副本）
  const handleSave = async () => {
    try {
      if (!selectedTemplate) return
      if (isBuiltin) {
        const nextName = editName.trim() && editName.trim() !== selectedTemplate.name
          ? editName.trim()
          : `${selectedTemplate.name} 副本`
        const cloned = createNewTemplate({
          name: nextName,
          desc: editDesc,
          accentColor: editColor,
          css: editCss,
        })
        await saveCustomTemplate(cloned)
        setTemplates(await fetchAllTemplates())
        setSelectedId(cloned.id)
        setIsDirty(false)
        setSaved(true)
        toast.success(`已另存为自定义样式「${cloned.name}」`)
        window.setTimeout(() => setSaved(false), 2000)
        return
      }
      const updated: TemplateItem = {
        ...selectedTemplate,
        name: editName.trim() || selectedTemplate.name,
        desc: editDesc,
        accentColor: editColor,
        css: editCss,
        isBuiltin: false,
      }
      await saveCustomTemplate(updated)
      setTemplates(await fetchAllTemplates())
      setIsDirty(false)
      setSaved(true)
      toast.success("样式已保存")
      window.setTimeout(() => setSaved(false), 2000)
    } catch (error) {
      toast.error(extractErrorMessage(error, "保存失败"))
    }
  }

  // 复制当前样式
  const handleClone = async () => {
    try {
      if (!selectedTemplate) return
      const cloned = createNewTemplate({
        name: `${editName.trim() || selectedTemplate.name} 副本`,
        desc: editDesc,
        accentColor: editColor,
        css: editCss,
      })
      await saveCustomTemplate(cloned)
      setTemplates(await fetchAllTemplates())
      setSelectedId(cloned.id)
      toast.success(`已复制为「${cloned.name}」`)
    } catch (error) {
      toast.error(extractErrorMessage(error, "复制失败"))
    }
  }

  // 新建样式
  const handleNewTemplate = async () => {
    try {
      const created = createNewTemplate()
      await saveCustomTemplate(created)
      setTemplates(await fetchAllTemplates())
      setSelectedId(created.id)
    } catch (error) {
      toast.error(extractErrorMessage(error, "新建样式失败"))
    }
  }

  // 删除自定义样式
  const handleDelete = () => {
    if (isBuiltin || !selectedTemplate) return
    showConfirm({
      message: `确定删除「${selectedTemplate.name}」？`,
      detail: "删除后无法恢复。",
      confirmText: "删除",
      danger: true,
      onConfirm: async () => {
        try {
          await deleteCustomTemplate(selectedId)
          setTemplates(await fetchAllTemplates())
          setSelectedId(DEFAULT_WECHAT_TEMPLATE_ID)
        } catch (error) {
          toast.error(extractErrorMessage(error, "删除失败"))
        }
      },
    })
  }

  // AI 生成样式
  const handleAIGenerate = async () => {
    if (!aiPrompt.trim()) {
      toast.warn("请先输入风格描述")
      return
    }
    try {
      setAiGenerating(true)
      setAiPreviewCss("")
      const aiConfig = loadAIConfig()
      setAiPreviewCss(await generateArticleStyle(aiPrompt, editCss, aiConfig))
    } catch (err: unknown) {
      toast.error(extractErrorMessage(err, "生成失败"))
    } finally {
      setAiGenerating(false)
    }
  }

  // 应用 AI 预览结果
  const handleApplyAI = async () => {
    if (!aiPreviewCss) return
    if (isBuiltin) {
      const template = createNewTemplate({
        name: `${editName} · AI`,
        desc: aiPrompt,
        accentColor: editColor,
        css: aiPreviewCss,
      })
      try {
        await saveCustomTemplate(template)
        setTemplates(await fetchAllTemplates())
        setSelectedId(template.id)
      } catch (error) {
        toast.error(extractErrorMessage(error, "保存失败"))
        return
      }
    } else {
      setEditCss(aiPreviewCss)
      setIsDirty(true)
    }
    setAiPreviewCss("")
    setAiPanelOpen(false)
    toast.success(isBuiltin ? "已另存为我的样式" : "样式已应用，记得点击保存样式")
  }

  // CSS textarea Tab 键支持
  const handleCssKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab") {
      e.preventDefault()
      const el = e.currentTarget
      const start = el.selectionStart
      const end = el.selectionEnd
      const newVal = `${el.value.slice(0, start)}  ${el.value.slice(end)}`
      setEditCss(newVal)
      setIsDirty(true)
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2
      })
    }
  }

  const handleOptimizeCss = async () => {
    if (optimizingCss || !editCss.trim()) return
    setOptimizingCss(true)
    try {
      const res = await optimizeWechatCss(editCss, false)
      setEditCss(res.css)
      setIsDirty(true)
      if (res.warnings.length > 0) {
        toast.warn(`清洗完成（${res.stats.elapsedMs}ms），提醒：${res.warnings[0]}`)
      } else {
        toast.success(`微信 CSS 校验通过并已规范化（${res.stats.elapsedMs}ms）`)
      }
    } catch (error) {
      toast.error(extractErrorMessage(error, "CSS 清洗校验失败"))
    } finally {
      setOptimizingCss(false)
    }
  }

  const handleRagRecommend = async () => {
    if (recommending) return
    setRecommending(true)
    try {
      const aiPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(aiRequestConfig(loadAIConfig())),
      )
      const res = await recommendArticleStyles(styleQuery.trim() || "结合我的知识库历史文章推荐最适合的公众号排版样式", aiPayload)
      setRagRecs(res.recommendations)
      setRagRecCount(res.ragUsedCount)
      if (res.recommendations[0]) {
        setSelectedId(res.recommendations[0].id)
      }
      toast.success(
        res.ragUsedCount > 0
          ? `已结合 ${res.ragUsedCount} 篇 RAG 知识库文章推荐 ${res.recommendations.length} 款样式`
          : `已为你推荐 ${res.recommendations.length} 款样式`,
      )
    } catch (error) {
      toast.error(extractErrorMessage(error, "RAG 样式推荐失败"))
    } finally {
      setRecommending(false)
    }
  }

  return (
    <WorkspaceLayout activePath="/styles" breadcrumb="样式库">
      <div className="se-page">
        <div className="ws-page se-page-inner">
          <header className="ws-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">样式库</h1>
            </div>
            <div className="ws-page-actions">
              {isDirty && <span className="se-unsaved" role="status">未保存</span>}
              <Button variant="secondary" onClick={() => void handleRagRecommend()} disabled={recommending || aiGenerating}>
                {recommending ? <Loader2 size={14} className="se-spin" /> : <Sparkles size={14} />}
                {recommending ? "RAG 匹配中…" : "RAG 推荐样式"}
              </Button>
              {!isBuiltin && (
                <>
                  <Button variant="ghost" onClick={handleClone} disabled={aiGenerating} title="复制当前样式">
                    <Copy size={14} />
                    复制
                  </Button>
                  <Button variant="danger" onClick={handleDelete} disabled={aiGenerating} title="删除当前自定义样式">
                    <Trash2 size={14} />
                    删除
                  </Button>
                </>
              )}
              <Button variant="secondary" onClick={handleNewTemplate} disabled={aiGenerating}>
                <Plus size={14} />
                新建样式
              </Button>
              <Button variant="primary" onClick={handleSave} disabled={aiGenerating}>
                {saved ? <Check size={14} /> : <Save size={14} />}
                {saved ? "已保存" : "保存样式"}
              </Button>
            </div>
          </header>

          {/* ── 统一三栏白色 Studio 卡片 ── */}
          <section className="se-studio" aria-label="样式编辑器">
            {/* Column 1: 样式模板 */}
            <aside className="se-col se-col--list" aria-label="样式模板列表">
              <div className="se-col-head">
                <h2 className="se-col-title">样式模板（{templates.length}）</h2>
              </div>
              <div className="se-list-search">
                <Search size={13} />
                <Input
                  value={styleQuery}
                  onChange={e => setStyleQuery(e.target.value)}
                  placeholder="搜索风格、行业或颜色…"
                  aria-label="搜索样式模板"
                />
              </div>
              {ragRecs.length > 0 && (
                <div className="se-rag-rec-box">
                  <div className="se-rag-rec-head">
                    <span>RAG 智能推荐{ragRecCount > 0 ? `（参考 ${ragRecCount} 篇）` : ""}</span>
                    <Button variant="plain" onClick={() => setRagRecs([])} aria-label="收起推荐">
                      <X size={12} />
                    </Button>
                  </div>
                  {ragRecs.map(rec => (
                    <Button
                      key={rec.id}
                      variant="plain"
                      className={`se-rag-rec-item${selectedId === rec.id ? " is-active" : ""}`}
                      onClick={() => setSelectedId(rec.id)}
                    >
                      <strong>{rec.name}</strong>
                      <small>{rec.reason}</small>
                    </Button>
                  ))}
                </div>
              )}
              <div className="se-list-scroll">
                {TEMPLATE_CATEGORIES.map(cat => {
                  const kw = styleQuery.trim().toLowerCase()
                  const groupItems = templates.filter(t => {
                    if (getTemplateCategory(t.id, t.isBuiltin) !== cat.id) return false
                    if (!kw) return true
                    return `${t.name} ${t.desc} ${t.id} ${cat.label}`.toLowerCase().includes(kw)
                  })
                  if (groupItems.length === 0) return null
                  return (
                    <div key={cat.id} className="se-list-group">
                      <div className="se-list-divider">{cat.label} · {groupItems.length}</div>
                      {groupItems.map(t => {
                        const active = selectedId === t.id
                        return (
                          <Button
                            variant="plain"
                            key={t.id}
                            className={`se-tmpl-item${active ? " is-active" : ""}`}
                            disabled={aiGenerating}
                            onClick={() => setSelectedId(t.id)}
                            title={t.desc}
                          >
                            <span className="se-tmpl-name">
                              <span className="se-tmpl-swatch" style={{ background: t.accentColor }} />
                              {t.name}
                            </span>
                            {t.id === DEFAULT_WECHAT_TEMPLATE_ID && (
                              <span className="se-tmpl-tag">旗舰</span>
                            )}
                          </Button>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            </aside>

            {/* Column 2: 样式代码 */}
            <div className="se-col se-col--code">
              <div className="se-col-head">
                <div className="se-col-head-left">
                  <h2 className="se-col-title">样式代码</h2>
                  {!isBuiltin && (
                    <Input
                      id="style-template-name"
                      className="se-inline-name"
                      aria-label="模板名称"
                      value={editName}
                      onChange={e => {
                        setEditName(e.target.value)
                        setIsDirty(true)
                      }}
                      placeholder="输入样式名称"
                    />
                  )}
                </div>
                <div className="se-col-head-right">
                  <Button
                    variant="plain"
                    className="se-ai-trigger"
                    disabled={optimizingCss || !editCss.trim()}
                    onClick={() => void handleOptimizeCss()}
                    title="使用 Rust lightningcss 校验并清洗微信不兼容 CSS"
                  >
                    {optimizingCss ? <Loader2 size={12} className="se-spin" /> : <Check size={12} />}
                    清洗校验
                  </Button>
                  <Button
                    variant="plain"
                    className={`se-ai-trigger${aiPanelOpen ? " is-open" : ""}`}
                    aria-expanded={aiPanelOpen}
                    onClick={() => setAiPanelOpen(v => !v)}
                    title="使用 AI 生成排版 CSS"
                  >
                    <Wand2 size={12} />
                    AI 生成
                  </Button>
                  <span className="se-code-pill">CSS</span>
                </div>
              </div>

              {!isBuiltin && (
                <div className="se-meta-strip">
                  <Input
                    id="style-template-description"
                    className="se-meta-desc"
                    aria-label="样式说明"
                    value={editDesc}
                    onChange={e => {
                      setEditDesc(e.target.value)
                      setIsDirty(true)
                    }}
                    placeholder="添加一句话风格描述…"
                  />
                  <label className="se-color-inline" htmlFor="style-template-color">
                    <Input
                      type="color"
                      id="style-template-color"
                      className="se-color-picker"
                      value={editColor}
                      onChange={e => {
                        setEditColor(e.target.value)
                        setIsDirty(true)
                      }}
                    />
                    <span className="se-color-hex">{editColor}</span>
                  </label>
                </div>
              )}

              {aiPanelOpen && (
                <div className="se-ai-drawer">
                  <div className="se-ai-drawer-head">
                    <span className="se-ai-drawer-title">描述想要的排版风格，AI 将生成配套 CSS</span>
                    <Button
                      variant="plain"
                      className="se-ai-close"
                      aria-label="关闭 AI 生成面板"
                      onClick={() => setAiPanelOpen(false)}
                    >
                      <X size={14} />
                    </Button>
                  </div>
                  <div className="se-ai-tags">
                    {AI_STYLE_TAGS.map(tag => (
                      <Button
                        variant="plain"
                        key={tag}
                        className="se-ai-tag"
                        onClick={() => setAiPrompt(tag)}
                      >
                        {tag}
                      </Button>
                    ))}
                  </div>
                  <Textarea
                    className="se-ai-input"
                    value={aiPrompt}
                    onChange={e => setAiPrompt(e.target.value)}
                    placeholder="例如：白底墨绿主色，标题稳重醒目，引用块左侧细线搭配暖灰底色，正文行高舒展…"
                    rows={2}
                  />
                  <div className="se-ai-actions">
                    <Button
                      variant="primary"
                      onClick={handleAIGenerate}
                      disabled={aiGenerating || !aiPrompt.trim()}
                    >
                      {aiGenerating ? (
                        <>
                          <Loader2 size={14} className="se-ai-spin" />
                          生成中…
                        </>
                      ) : (
                        <>
                          <Wand2 size={14} />
                          生成 CSS
                        </>
                      )}
                    </Button>
                    {aiPreviewCss && (
                      <>
                        <Button variant="secondary" onClick={() => setAiPreviewCss("")}>
                          取消预览
                        </Button>
                        <Button variant="primary" onClick={handleApplyAI}>
                          <Check size={14} />
                          {isBuiltin ? "另存为我的样式" : "应用到当前样式"}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {isBuiltin && isDirty && (
                <div className="se-builtin-hint" role="status">
                  内置样式不直接覆盖，点击右上角「保存样式」将另存为自定义样式。
                </div>
              )}

              <div className="se-code-body">
                <Textarea
                  ref={cssTextareaRef}
                  className="se-css-textarea"
                  aria-label="样式代码 CSS 编辑器"
                  value={aiPreviewCss || editCss}
                  onChange={e => {
                    if (aiPreviewCss) setAiPreviewCss("")
                    setEditCss(e.target.value)
                    setIsDirty(true)
                  }}
                  onKeyDown={handleCssKeyDown}
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  placeholder="#wemd { ... }"
                />
              </div>
            </div>

            {/* Column 3: 文章预览 */}
            <div className="se-col se-col--preview">
              <div className="se-col-head">
                <h2 className="se-col-title">文章预览</h2>
                <div className="se-col-head-right">
                  <Button
                    variant="plain"
                    className={`se-preview-toggle${previewDarkMode ? " is-active" : ""}`}
                    onClick={() => setPreviewDarkMode(d => !d)}
                    title="模拟微信深色模式"
                  >
                    {previewDarkMode ? <Moon size={12} /> : <Sun size={12} />}
                  </Button>
                  <Button
                    variant="plain"
                    className={`se-preview-toggle${previewMode === "components" ? " is-active" : ""}`}
                    onClick={() => setPreviewMode(m => (m === "article" ? "components" : "article"))}
                    title={previewMode === "article" ? "切换组件总览" : "切换文章预览"}
                  >
                    {previewMode === "article" ? "组件" : "文章"}
                  </Button>
                  <Button
                    variant="plain"
                    className="se-viewport-pill"
                    onClick={() => setPreviewViewport(v => (v === "mobile" ? "wide" : "mobile"))}
                    title="点击切换手机 375px / 宽屏预览"
                  >
                    {previewViewport === "mobile" ? "375 px" : "宽屏"}
                  </Button>
                </div>
              </div>

              <div className={`se-preview-scroll${previewDarkMode ? " is-wechat-dark" : ""}`}>
                <div className={`se-preview-measure se-preview-measure--${previewViewport}`}>
                  <div
                    id="wemd"
                    ref={previewContainerRef}
                    dangerouslySetInnerHTML={{ __html: sanitizeHtml(previewHtml) }}
                  />
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </WorkspaceLayout>
  )
}
