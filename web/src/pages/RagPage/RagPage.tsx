import { fetchJson, searchRagWithModel } from "../../utils/apiHelpers"
import { Collapse, Input, SelectField, Textarea } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
/**
 * RAG 知识库工作台  /rag
 * - 顶部全宽索引健康概览条（状态 + 4 项核心指标 + 一键重建）
 * - 左栏：向量与召回配置（远端 API / 本地模型 / 智谱云知识库三合一标签页）
 * - 右栏：语义召回调试台（即时检索 + 相似度条 + 召回机制简明引导）
 */
import { useCallback, useEffect, useState, useRef } from 'react'
import {
  Database, RefreshCw, Search,
  FileText, Layers, BookOpen, AlertCircle, CheckCircle,
  ExternalLink, Cpu, Zap, Cloud, Info, SlidersHorizontal,
} from 'lucide-react'
import { toast } from '../../components/Toast/Toast'
import WorkspaceLayout from '../../layouts/WorkspaceLayout'
import { useConfigStore, updateLocalConfig } from '../../store/useConfigStore'
import './RagPage.css'

interface IndexStatus {
  indexed: boolean
  size?: number
  updatedAt?: string
  indexDir?: string
  building?: boolean
  progress?: string
  buildError?: string | null
  buildResult?: { indexed: number; chunks: number } | null
  startedAt?: string | null
  needsRebuild?: boolean
  embedMode?: string | null
  model?: string | null
  dimensions?: number | string | null
  chunks?: number | string | null
  docs?: number | string | null
}

interface RagDoc {
  content: string
  source: string
  type: string
  dir: string
  score: number
}

type RagConfigTab = 'remote' | 'local' | 'cloud'

const TYPE_CONFIG: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  article:         { label: '往期文章',   color: 'peach',    icon: <FileText size={13} /> },
  task:            { label: '任务参考',   color: 'lavender', icon: <Layers size={13} /> },
  materials:       { label: '素材参考',   color: 'ochre',    icon: <BookOpen size={13} /> },
  task_sub:        { label: '任务参考',   color: 'lavender', icon: <Layers size={13} /> },
  zhipu_knowledge: { label: '智谱云知识库', color: 'mint',   icon: <Database size={13} /> },
}

const PRESET_MODELS = [
  'embedding-3',
  'text-embedding-3-small',
  'text-embedding-3-large',
  'qwen3-embedding',
]

const LOCAL_MODEL_PRESETS = [
  { id: '',                                                    label: 'multilingual-e5-small',              dims: 384,  size: '~120 MB', note: '速度最快',   url: 'https://huggingface.co/intfloat/multilingual-e5-small' },
  { id: 'Xenova/multilingual-e5-base',                        label: 'multilingual-e5-base',               dims: 768,  size: '~280 MB', note: '质量更高',   url: 'https://huggingface.co/intfloat/multilingual-e5-base' },
  { id: 'Xenova/multilingual-e5-large',                       label: 'multilingual-e5-large',              dims: 1024, size: '~560 MB', note: '最高质量',   url: 'https://huggingface.co/intfloat/multilingual-e5-large' },
  { id: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',       label: 'paraphrase-multilingual-MiniLM-L12-v2', dims: 384, size: '~120 MB', note: '句子语义匹配', url: 'https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2' },
]

const SAMPLE_QUERIES = ['写作结构与选题思路', '复盘与经验总结', '个人成长与方法论']

function fmtSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(2)} MB`
}

function fmtCount(value: number | string | null | undefined): string {
  if (value == null || value === '') return '—'
  const n = Number(value)
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : String(value)
}

export default function RagPage() {
  const { localConfig } = useConfigStore()

  // ── 配置模式：remote | local | cloud ─────────────────────────────────────────
  const [configTab, setConfigTab] = useState<RagConfigTab>(
    localConfig.embeddingApiKey ? 'remote' : 'local'
  )

  // ── 远端 API 配置 ────────────────────────────────────────────────────────────
  const [embKey,     setEmbKey]     = useState(localConfig.embeddingApiKey       || '')
  const [embUrl,     setEmbUrl]     = useState(localConfig.embeddingBaseUrl      || 'https://api.openai.com/v1')
  const [embModel,   setEmbModel]   = useState(localConfig.embeddingModel        || 'text-embedding-3-small')
  const [embDims,    setEmbDims]    = useState(localConfig.embeddingDimensions   || '')
  const [embInstr,   setEmbInstr]   = useState(localConfig.embeddingInstruction  || '')
  const [embHeaders, setEmbHeaders] = useState(localConfig.embeddingExtraHeaders || '')
  const [headersErr, setHeadersErr] = useState(false)

  // ── 限流控制 ─────────────────────────────────────────────────────────────────
  const [embBatchSize,  setEmbBatchSize]  = useState(localConfig.embeddingBatchSize    || '1')
  const [embBatchDelay, setEmbBatchDelay] = useState(localConfig.embeddingBatchDelayMs || '3000')

  // ── 本地模型与云知识库配置 ────────────────────────────────────────────────────
  const [localModel, setLocalModel] = useState(localConfig.localEmbeddingModel || '')
  const [knowledgeMode, setKnowledgeMode] = useState(localConfig.zhipuKnowledgeMode || 'off')
  const [knowledgeIds, setKnowledgeIds] = useState(localConfig.zhipuKnowledgeIds || '')
  const [knowledgeRecall, setKnowledgeRecall] = useState(localConfig.zhipuKnowledgeRecallMethod || 'mixed')
  const [knowledgeRerank, setKnowledgeRerank] = useState(localConfig.zhipuKnowledgeRerank !== false)

  // ── 脏标记 ───────────────────────────────────────────────────────────────────
  const [embDirty, setEmbDirty] = useState(false)

  // ── 索引状态 ─────────────────────────────────────────────────────────────────
  const [status,   setStatus]   = useState<IndexStatus | null>(null)
  const [building, setBuilding] = useState(false)
  const [buildLog, setBuildLog] = useState<{ ok: boolean; msg: string } | null>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // ── 搜索 ─────────────────────────────────────────────────────────────────────
  const [query,     setQuery]     = useState('')
  const [searching, setSearching] = useState(false)
  const [results,   setResults]   = useState<RagDoc[] | null>(null)

  const usesZhipuEmbedding = embUrl.includes('open.bigmodel.cn') || /^embedding-[23]$/i.test(embModel)
  const effectiveKey = embKey
    || (usesZhipuEmbedding ? localConfig.zhipuApiKey : '')
    || localConfig.articleApiKey
    || ''
  const hasKey = !!effectiveKey

  const headersValid = !embHeaders || (() => {
    try { JSON.parse(embHeaders); return true } catch { return false }
  })()

  const embAiConfig = {
    embeddingApiKey:       effectiveKey,
    embeddingBaseUrl:      embUrl    || 'https://api.openai.com/v1',
    embeddingModel:        embModel  || 'text-embedding-3-small',
    embeddingDimensions:   embDims   ? Number(embDims)        : undefined,
    embeddingInstruction:  embInstr  || undefined,
    embeddingExtraHeaders: embHeaders || undefined,
    localEmbeddingModel:   localModel || undefined,
    embeddingBatchSize:    embBatchSize  ? Number(embBatchSize)  : undefined,
    embeddingBatchDelayMs: embBatchDelay ? Number(embBatchDelay) : undefined,
    zhipuApiKey: localConfig.zhipuApiKey,
    zhipuKnowledgeMode: knowledgeMode,
    zhipuKnowledgeIds: knowledgeIds,
    zhipuKnowledgeRecallMethod: knowledgeRecall,
    zhipuKnowledgeRerank: knowledgeRerank,
  }

  const fetchStatus = useCallback(async () => {
    try {
      const data = await fetchJson<IndexStatus>('/api/rag/status')
      setStatus(data)
      if (!data.building && pollRef.current) {
        clearInterval(pollRef.current)
        pollRef.current = null
        if (data.buildError) {
          setBuildLog({ ok: false, msg: `失败：${data.buildError}` })
          setBuilding(false)
        } else if (data.buildResult) {
          setBuildLog({ ok: true, msg: `成功索引 ${data.buildResult.indexed} 篇文档，切分为 ${data.buildResult.chunks} 个片段` })
          setBuilding(false)
        }
      }
    } catch {
      setStatus({ indexed: false })
    }
  }, [])

  useEffect(() => {
    void fetchStatus()
    return () => { if (pollRef.current) clearInterval(pollRef.current) }
  }, [fetchStatus])

  function startPolling() {
    if (pollRef.current) return
    pollRef.current = setInterval(() => { void fetchStatus() }, 1500)
  }

  function mark() { setEmbDirty(true) }

  function saveEmbConfig() {
    if (embHeaders && !headersValid) { toast.error('Extra Headers 不是合法的 JSON'); return }
    updateLocalConfig({
      embeddingApiKey:       embKey,
      embeddingBaseUrl:      embUrl,
      embeddingModel:        embModel,
      embeddingDimensions:   embDims,
      embeddingInstruction:  embInstr,
      embeddingExtraHeaders: embHeaders,
      localEmbeddingModel:   localModel,
      embeddingBatchSize:    embBatchSize  || '1',
      embeddingBatchDelayMs: embBatchDelay || '3000',
      zhipuKnowledgeMode: knowledgeMode,
      zhipuKnowledgeIds: knowledgeIds,
      zhipuKnowledgeRecallMethod: knowledgeRecall,
      zhipuKnowledgeRerank: knowledgeRerank,
    })
    setEmbDirty(false)
    setHeadersErr(false)
    toast.success('配置已保存')
  }

  async function handleBuild() {
    if (!hasKey && !localModel) { toast.error('请先配置 API Key 或选择本地向量模型'); return }
    if (embDirty) { toast.warn('配置有未保存的改动，请先保存'); return }
    setBuilding(true)
    setBuildLog(null)
    try {
      const data = await fetchJson<{ error?: string }>('/api/rag/index', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ aiConfig: embAiConfig }),
      })
      if (data.error) throw new Error(data.error)
      await fetchStatus()
      startPolling()
    } catch (e: unknown) {
      const msg = (e as Error).message
      setBuildLog({ ok: false, msg: `失败：${msg}` })
      toast.error('构建失败：' + msg)
      setBuilding(false)
    }
  }

  async function handleSearch(overrideQuery?: string) {
    const target = (overrideQuery ?? query).trim()
    if (!target) return
    const knowledgeReady = knowledgeMode !== 'off' && !!knowledgeIds.trim() && !!localConfig.zhipuApiKey
    if (!hasKey && !localModel && !knowledgeReady) { toast.error('请先配置本地索引或智谱云知识库'); return }
    if (overrideQuery !== undefined) setQuery(overrideQuery)
    setSearching(true)
    setResults(null)
    try {
      const data = await searchRagWithModel<{ results: RagDoc[] }>({ query: target, topK: 6, aiConfig: embAiConfig })
      setResults(data.results)
    } catch (e: unknown) {
      toast.error('搜索失败：' + (e as Error).message)
    } finally {
      setSearching(false)
    }
  }

  const isBuilding = Boolean(building || status?.building)
  const canBuild = (hasKey || !!localModel) && !embDirty
  const cloudReady = knowledgeMode !== 'off' && !!knowledgeIds.trim() && !!localConfig.zhipuApiKey
  const isCustomLocal = !!localModel && !LOCAL_MODEL_PRESETS.find(m => m.id === localModel)
  const canSearch = Boolean(status?.indexed || cloudReady)

  const activeSourceLabel = knowledgeMode === 'remote'
    ? (cloudReady ? '仅智谱云' : '云知识库待配置')
    : knowledgeMode === 'hybrid'
      ? (cloudReady ? '本地 + 智谱云' : '仅本地索引')
      : '本地 HNSWLib'

  const currentModelSummary = status?.model && status.model !== 'unknown'
    ? `${status.model.split('/').pop()}${status.dimensions != null ? ` · ${status.dimensions} 维` : ''}`
    : hasKey
      ? (embModel || 'text-embedding-3-small')
      : (LOCAL_MODEL_PRESETS.find(m => m.id === localModel)?.label ?? (localModel || 'multilingual-e5-small'))

  const footerStatusText = configTab === 'remote'
    ? (hasKey
      ? `${embKey ? '专用 Key' : '公共 Key 复用'} · ${embModel || 'text-embedding-3-small'}`
      : '未配置 Key，将回落至本地模型')
    : configTab === 'local'
      ? (localModel
        ? `已选择：${LOCAL_MODEL_PRESETS.find(m => m.id === localModel)?.label ?? localModel}`
        : '默认使用 multilingual-e5-small（384 维）')
      : (cloudReady
        ? '已就绪 · 文章生成将自动召回云知识片段'
        : knowledgeMode === 'off'
          ? '当前未启用智谱云知识库'
          : '请补充智谱公共 Key 与知识库 ID')

  return (
    <WorkspaceLayout activePath="/rag" breadcrumb="知识库">
      <div className="rp-root">
        <div className="ws-page rp-page">
          <header className="ws-page-head rp-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">知识库</h1>
              <p className="ws-page-sub">管理语义向量模型、本地知识索引与智谱云知识库，实时验证往期文章与参考素材召回效果。</p>
            </div>
          </header>

          {/* ══ 顶部全宽索引健康概览条 ══ */}
          <section className="rp-hero-card" aria-label="索引状态概览">
            <div className="rp-hero-top">
              <div className="rp-hero-status">
                <div className={`rp-hero-icon ${isBuilding ? 'is-building' : status?.indexed ? 'is-ready' : 'is-warn'}`}>
                  {status === null ? (
                    <span className="rp-dot-loading" />
                  ) : isBuilding ? (
                    <RefreshCw size={18} className="rp-spin" />
                  ) : status.indexed ? (
                    <CheckCircle size={18} />
                  ) : (
                    <AlertCircle size={18} />
                  )}
                </div>
                <div className="rp-hero-copy">
                  <div className="rp-hero-title-row">
                    <h2>
                      {status === null && '正在检查索引状态…'}
                      {status !== null && isBuilding && `索引构建中：${status.progress || '准备中…'}`}
                      {status !== null && !isBuilding && !status.indexed && '尚未建立本地索引'}
                      {status !== null && !isBuilding && status.indexed && '本地向量索引已就绪'}
                    </h2>
                    <span className="rp-model-chip">
                      {status?.embedMode === 'local' && <Cpu size={11} aria-hidden="true" />}
                      {currentModelSummary}
                    </span>
                  </div>
                  <p className="rp-hero-sub">
                    {status?.building && status.startedAt
                      ? `开始于 ${new Date(status.startedAt).toLocaleTimeString('zh-CN')}`
                      : status?.indexed && status.updatedAt
                        ? `最近更新：${new Date(status.updatedAt).toLocaleString('zh-CN')}`
                        : '扫描服务端草稿（正文、任务与素材），切片向量化后存入 HNSWLib 供写稿自动召回'}
                  </p>
                </div>
              </div>

              <div className="rp-hero-actions">
                <Button
                  variant="brand"
                  type="button"
                  className={`rp-rebuild-btn${isBuilding ? ' rp-btn-loading' : ''}`}
                  onClick={handleBuild}
                  disabled={isBuilding || !canBuild}
                  title={
                    !hasKey && !localModel ? '请先配置 API Key 或选择本地模型'
                      : embDirty ? '请先保存配置'
                      : ''
                  }
                >
                  <RefreshCw size={14} className={isBuilding ? 'rp-spin' : ''} />
                  {isBuilding ? '构建中…' : status?.indexed ? '重新构建' : '立即构建'}
                </Button>
              </div>
            </div>

            {isBuilding && (
              <div className="rp-progress-bar">
                <div className="rp-progress-bar-inner rp-progress-bar-animate" />
              </div>
            )}

            <div className="rp-kpi-strip">
              <div className="rp-kpi-cell">
                <span className="rp-kpi-label">已索引文档</span>
                <strong className="rp-kpi-value">
                  {status?.indexed ? `${fmtCount(status.docs)} 篇` : '—'}
                </strong>
              </div>
              <div className="rp-kpi-cell">
                <span className="rp-kpi-label">向量切片</span>
                <strong className="rp-kpi-value">
                  {status?.indexed ? `${fmtCount(status.chunks)} 段` : '—'}
                </strong>
              </div>
              <div className="rp-kpi-cell">
                <span className="rp-kpi-label">索引体积</span>
                <strong className="rp-kpi-value">
                  {status?.indexed && status.size != null ? fmtSize(status.size) : '—'}
                </strong>
              </div>
              <div className="rp-kpi-cell">
                <span className="rp-kpi-label">召回来源</span>
                <strong className="rp-kpi-value rp-kpi-value--text">{activeSourceLabel}</strong>
              </div>
            </div>

            <div className="rp-hero-foot">
              <Info size={13} aria-hidden="true" />
              <span>知识库只索引<strong>服务端存储</strong>的文章（本地草稿不在范围内）；写完新文章或切换向量模型后点击「重新构建」刷新索引。</span>
            </div>

            {status?.indexed && status?.needsRebuild && !isBuilding && (
              <div className="rp-build-log rp-build-log--warn">
                当前索引为旧版本格式（缺少 meta），检索时会自动兼容，建议点右上角「重新构建」生成完整索引。
              </div>
            )}

            {buildLog && !isBuilding && (
              <div className={`rp-build-log${buildLog.ok ? '' : ' rp-build-log--error'}`}>
                {buildLog.msg}
              </div>
            )}
          </section>

          {/* ══ 主工作区双栏（左：三合一向量配置 / 右：实时召回调试台） ══ */}
          <div className="rp-workbench">
            {/* ── 左栏：向量与召回配置 ── */}
            <section className="rp-panel rp-config-panel" aria-label="向量与召回配置">
              <div className="rp-panel-head">
                <div>
                  <h2 className="rp-panel-title">向量与召回配置</h2>
                  <p className="rp-panel-desc">统一管理远端 Embedding、本地离线模型与智谱云知识库。</p>
                </div>
                {embDirty && <span className="rp-badge-dirty">有未保存修改</span>}
              </div>

              {/* 零抖动下划线三标签栏 */}
              <div className="rp-tabs" role="tablist" aria-label="知识库配置分区">
                <Button
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={configTab === 'remote'}
                  className={`rp-tab${configTab === 'remote' ? ' rp-tab--active' : ''}`}
                  onClick={() => setConfigTab('remote')}
                >
                  <Zap size={13} aria-hidden="true" />
                  远端 API
                  <span className={`rp-tab-dot ${hasKey ? 'rp-tab-dot--ok' : 'rp-tab-dot--warn'}`} />
                </Button>
                <Button
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={configTab === 'local'}
                  className={`rp-tab${configTab === 'local' ? ' rp-tab--active' : ''}`}
                  onClick={() => setConfigTab('local')}
                >
                  <Cpu size={13} aria-hidden="true" />
                  本地模型
                  {!hasKey && <span className="rp-tab-dot rp-tab-dot--ok" />}
                </Button>
                <Button
                  variant="plain"
                  type="button"
                  role="tab"
                  aria-selected={configTab === 'cloud'}
                  className={`rp-tab${configTab === 'cloud' ? ' rp-tab--active' : ''}`}
                  onClick={() => setConfigTab('cloud')}
                >
                  <Cloud size={13} aria-hidden="true" />
                  智谱云知识库
                  {cloudReady && <span className="rp-tab-dot rp-tab-dot--ok" />}
                </Button>
              </div>

              <div className="rp-config-body">
                {/* ── Tab 1: 远端 API ── */}
                {configTab === 'remote' && (
                  <div className="rp-config-card">
                    <div className="rp-field-grid">
                      <div className="rp-field rp-field--span2">
                        <label className="rp-field-label">
                          API Key
                          <span className="rp-field-hint">留空时复用同服务商公共 Key；智谱端点自动复用智谱公共 Key</span>
                        </label>
                        <Input
                          className="rp-input rp-input-mono"
                          type="password"
                          placeholder={usesZhipuEmbedding && localConfig.zhipuApiKey ? '留空使用智谱公共 Key（已配置）' : localConfig.articleApiKey ? '留空使用文章 Key（已配置）' : 'sk-...'}
                          value={embKey}
                          onChange={e => { setEmbKey(e.target.value); mark() }}
                        />
                      </div>

                      <div className="rp-field">
                        <label className="rp-field-label">
                          Base URL
                          <span className="rp-field-hint">OpenAI 兼容接口</span>
                        </label>
                        <Input
                          className="rp-input rp-input-mono"
                          placeholder="https://api.openai.com/v1"
                          value={embUrl}
                          onChange={e => { setEmbUrl(e.target.value); mark() }}
                        />
                      </div>

                      <div className="rp-field">
                        <label className="rp-field-label">
                          模型
                          <span className="rp-field-hint">与服务商支持的模型对应</span>
                        </label>
                        <Input
                          className="rp-input rp-input-mono"
                          placeholder="text-embedding-3-small"
                          value={embModel}
                          onChange={e => { setEmbModel(e.target.value); mark() }}
                          list="rp-model-list"
                        />
                        <datalist id="rp-model-list">
                          {PRESET_MODELS.map(m => <option key={m} value={m} />)}
                        </datalist>
                      </div>

                      <div className="rp-field rp-field--span2">
                        <div className="rp-preset-pills" aria-label="快捷模型预设">
                          <Button
                            variant="plain"
                            type="button"
                            className={`rp-preset-pill${usesZhipuEmbedding ? ' rp-preset-pill--active' : ''}`}
                            onClick={() => {
                              setEmbUrl('https://open.bigmodel.cn/api/paas/v4')
                              setEmbModel('embedding-3')
                              setEmbDims('2048')
                              mark()
                            }}
                          >
                            智谱 Embedding-3
                          </Button>
                          {PRESET_MODELS.map(m => (
                            <Button
                              variant="plain"
                              type="button"
                              key={m}
                              className={`rp-preset-pill${embModel === m ? ' rp-preset-pill--active' : ''}`}
                              onClick={() => { setEmbModel(m); mark() }}
                            >
                              {m}
                            </Button>
                          ))}
                        </div>
                      </div>

                      <div className="rp-field">
                        <label className="rp-field-label">
                          Dimensions
                          <span className="rp-field-hint">留空默认（Qwen3 建议 1024）</span>
                        </label>
                        <Input
                          className="rp-input rp-input-mono"
                          type="number"
                          placeholder="留空使用默认值"
                          value={embDims}
                          onChange={e => { setEmbDims(e.target.value); mark() }}
                        />
                      </div>

                      <div className="rp-field">
                        <label className="rp-field-label">
                          Instruction
                          <span className="rp-field-hint">Qwen3-Embedding 可选指令</span>
                        </label>
                        <Input
                          className="rp-input"
                          placeholder="如：检索与以下内容相关的往期文章"
                          value={embInstr}
                          onChange={e => { setEmbInstr(e.target.value); mark() }}
                        />
                      </div>
                    </div>

                    <Collapse
                      className="rp-advanced-collapse"
                      label={<><SlidersHorizontal size={13} aria-hidden="true" /> 高级参数与限流控制（Extra Headers / 批并发）</>}
                    >
                      <div className="rp-advanced-body">
                        <div className="rp-field">
                          <label className="rp-field-label">
                            Extra Headers
                            <span className="rp-field-hint">JSON 格式，如 Gitee AI 的 X-Failover-Enabled</span>
                          </label>
                          <Textarea
                            className={`rp-textarea rp-input-mono${headersErr ? ' rp-textarea--error' : ''}`}
                            placeholder={'{\n  "X-Failover-Enabled": "true"\n}'}
                            rows={3}
                            value={embHeaders}
                            onChange={e => {
                              setEmbHeaders(e.target.value); mark()
                              setHeadersErr(e.target.value !== '' && (() => { try { JSON.parse(e.target.value); return false } catch { return true } })())
                            }}
                          />
                          {headersErr && <span className="rp-field-error">不是合法的 JSON</span>}
                        </div>

                        <div className="rp-rate-limit">
                          <div className="rp-rate-limit-head">
                            <Zap size={13} />
                            限流控制
                            <span className="rp-field-hint">遇到 429 配额超限时调小并发、调大延迟</span>
                          </div>
                          <div className="rp-rate-limit-fields">
                            <div className="rp-field">
                              <label className="rp-field-label">
                                批并发数
                                <span className="rp-field-hint">默认 1</span>
                              </label>
                              <Input
                                className="rp-input rp-input-mono"
                                type="number" min={1} max={128}
                                value={embBatchSize}
                                onChange={e => { setEmbBatchSize(e.target.value); mark() }}
                              />
                            </div>
                            <div className="rp-field">
                              <label className="rp-field-label">
                                批次延迟 (ms)
                                <span className="rp-field-hint">默认 3000</span>
                              </label>
                              <Input
                                className="rp-input rp-input-mono"
                                type="number" min={0} max={10000}
                                value={embBatchDelay}
                                onChange={e => { setEmbBatchDelay(e.target.value); mark() }}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </Collapse>
                  </div>
                )}

                {/* ── Tab 2: 本地模型（2×2 紧凑卡片网格） ── */}
                {configTab === 'local' && (
                  <div className="rp-config-card">
                    <p className="rp-local-desc">
                      无远端 API Key 时自动使用本地模型（<code>@xenova/transformers</code>），首次运行自动下载权重。切换模型后请重建索引。
                    </p>

                    <div className="rp-local-grid">
                      {LOCAL_MODEL_PRESETS.map(m => {
                        const isActive = localModel === m.id
                        return (
                          <label
                            key={m.id}
                            className={`rp-local-card${isActive ? ' rp-local-card--active' : ''}`}
                            onClick={() => { setLocalModel(m.id); mark() }}
                          >
                            <div className="rp-local-card-top">
                              <span className={`rp-radio-dot${isActive ? ' rp-radio-dot--on' : ''}`} />
                              <span className="rp-local-model-name" title={m.label}>
                                {m.label}
                              </span>
                              {m.id === '' && <span className="rp-local-model-tag rp-local-model-tag--default">默认</span>}
                              <a
                                href={m.url}
                                target="_blank"
                                rel="noreferrer"
                                className="rp-local-model-link"
                                onClick={e => e.stopPropagation()}
                              >
                                <ExternalLink size={11} />HF
                              </a>
                            </div>
                            <div className="rp-local-card-meta">
                              <span>{m.dims} 维</span>
                              <span>{m.size}</span>
                              <span>{m.note}</span>
                            </div>
                          </label>
                        )
                      })}
                    </div>

                    <div className={`rp-local-custom${isCustomLocal ? ' rp-local-custom--active' : ''}`}>
                      <div className="rp-local-custom-head">
                        <span className={`rp-radio-dot${isCustomLocal ? ' rp-radio-dot--on' : ''}`} />
                        <span className="rp-local-custom-title">自定义模型 ID</span>
                        <span className="rp-field-hint">
                          需 <code>Xenova/</code> 前缀 ·{' '}
                          <a href="https://huggingface.co/models?library=transformers.js&pipeline_tag=feature-extraction" target="_blank" rel="noreferrer" className="rp-inline-link">
                            浏览 Transformers.js 模型
                          </a>
                        </span>
                      </div>
                      <Input
                        className="rp-input rp-input-mono"
                        placeholder="Xenova/your-model"
                        value={isCustomLocal ? localModel : ''}
                        onChange={e => { setLocalModel(e.target.value); mark() }}
                      />
                    </div>
                  </div>
                )}

                {/* ── Tab 3: 智谱云知识库 ── */}
                {configTab === 'cloud' && (
                  <div className="rp-config-card">
                    <div className="rp-field-grid">
                      <div className="rp-field">
                        <label className="rp-field-label">
                          召回模式
                          <span className="rp-field-hint">参与文章生成与右侧检索测试</span>
                        </label>
                        <SelectField
                          className="rp-input"
                          value={knowledgeMode}
                          onChange={event => { setKnowledgeMode(event.target.value as typeof knowledgeMode); mark() }}
                        >
                          <option value="off">关闭，仅使用本地索引</option>
                          <option value="remote">仅智谱云知识库</option>
                          <option value="hybrid">智谱云知识库 + 本地索引</option>
                        </SelectField>
                      </div>
                      <div className="rp-field">
                        <label className="rp-field-label">检索方式</label>
                        <SelectField
                          className="rp-input"
                          value={knowledgeRecall}
                          onChange={event => { setKnowledgeRecall(event.target.value as typeof knowledgeRecall); mark() }}
                          disabled={knowledgeMode === 'off'}
                        >
                          <option value="mixed">混合检索</option>
                          <option value="embedding">向量检索</option>
                          <option value="keyword">关键词检索</option>
                        </SelectField>
                      </div>
                      <div className="rp-field rp-field--span2">
                        <label className="rp-field-label">
                          知识库 ID
                          <span className="rp-field-hint">多个 ID 用逗号或换行分隔，最多 20 个</span>
                        </label>
                        <Textarea
                          className="rp-textarea rp-input-mono"
                          rows={3}
                          placeholder="knowledge-id-1, knowledge-id-2"
                          value={knowledgeIds}
                          onChange={event => { setKnowledgeIds(event.target.value); mark() }}
                          disabled={knowledgeMode === 'off'}
                        />
                      </div>
                      <label className="rp-checkbox-card rp-field--span2">
                        <Input
                          type="checkbox"
                          checked={knowledgeRerank}
                          onChange={event => { setKnowledgeRerank(event.target.checked); mark() }}
                          disabled={knowledgeMode === 'off'}
                        />
                        <div className="rp-local-model-info">
                          <div className="rp-local-model-name rp-local-model-name--sans">启用智谱 Rerank 重排</div>
                          <div className="rp-local-model-meta">提高最终召回排序质量，会产生对应服务费用</div>
                        </div>
                      </label>
                    </div>
                    <div className="rp-cloud-link-row">
                      <a className="rp-inline-link" href="https://open.bigmodel.cn/console/knowledge" target="_blank" rel="noreferrer">
                        打开智谱知识库控制台 <ExternalLink size={12} />
                      </a>
                    </div>
                  </div>
                )}
              </div>

              <footer className="rp-config-footer">
                <span className={`rp-config-status${configTab === 'remote' && !hasKey ? ' rp-config-status--warn' : ''}`}>
                  {footerStatusText}
                </span>
                <Button variant="brand" type="button" onClick={saveEmbConfig} disabled={!embDirty}>
                  保存配置
                </Button>
              </footer>
            </section>

            {/* ── 右栏：语义召回调试台 ── */}
            <aside className="rp-panel rp-search-panel" aria-label="相似度搜索测试">
              <div className="rp-panel-head">
                <div>
                  <h2 className="rp-panel-title">相似度搜索测试</h2>
                  <p className="rp-panel-desc">输入一句主题或观点，检验写稿时的语义召回精度。</p>
                </div>
                <span className="rp-topk-pill">Top 6</span>
              </div>

              <div className="rp-search-row">
                <Input
                  className="rp-input"
                  placeholder={canSearch ? '输入任意文本，回车测试语义召回…' : '请先构建索引或启用智谱云知识库'}
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') void handleSearch() }}
                  disabled={!canSearch}
                />
                <Button
                  variant="brand"
                  type="button"
                  onClick={() => void handleSearch()}
                  disabled={searching || !canSearch || !query.trim()}
                >
                  <Search size={14} />
                  {searching ? '检索中…' : '搜索'}
                </Button>
              </div>

              {canSearch && (
                <div className="rp-sample-row">
                  <span className="rp-sample-label">试试检索：</span>
                  {SAMPLE_QUERIES.map(sample => (
                    <Button
                      variant="plain"
                      type="button"
                      key={sample}
                      className="rp-sample-chip"
                      disabled={searching}
                      onClick={() => void handleSearch(sample)}
                    >
                      {sample}
                    </Button>
                  ))}
                </div>
              )}

              {results !== null ? (
                <div className="rp-results">
                  {results.length === 0 ? (
                    <div className="rp-no-result">没有找到高相关度内容，可以尝试更具体的关键词。</div>
                  ) : (
                    <>
                      <div className="rp-results-summary">命中 {results.length} 段高相关内容</div>
                      <div className="rp-result-grid">
                        {results.map((doc, i) => {
                          const cfg = TYPE_CONFIG[doc.type] || { label: doc.type, color: 'cream', icon: <FileText size={13} /> }
                          const simPct = Math.max(0, Math.min(100, Math.round(doc.type === 'zhipu_knowledge' ? 100 - doc.score * 100 : (1 - doc.score) * 100)))
                          return (
                            <article key={i} className={`rp-result-card rp-result-card--${cfg.color}`}>
                              <div className="rp-result-header">
                                <span className="rp-result-badge">{cfg.icon}{cfg.label}</span>
                                <span className="rp-result-dir" title={doc.dir}>{doc.dir}</span>
                                <span className="rp-result-sim">{simPct}%</span>
                              </div>
                              <div className="rp-result-meter" aria-hidden="true">
                                <div className="rp-result-meter-fill" style={{ width: `${simPct}%` }} />
                              </div>
                              <p className="rp-result-content">{doc.content}</p>
                            </article>
                          )
                        })}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="rp-search-empty">
                  <div className="rp-search-empty-title">向量召回工作流</div>
                  <ol className="rp-guide-steps">
                    <li>
                      <span className="rp-step-num">1</span>
                      <div>
                        <strong>选择向量模型</strong>
                        <p>配置远端 API Key 质量最佳；无 Key 时自动使用左侧本地模型。</p>
                      </div>
                    </li>
                    <li>
                      <span className="rp-step-num">2</span>
                      <div>
                        <strong>构建 HNSWLib 索引</strong>
                        <p>自动切片 <code>article_raw.md</code> / <code>task.md</code> / <code>materials.md</code> 并生成向量索引。</p>
                      </div>
                    </li>
                    <li>
                      <span className="rp-step-num">3</span>
                      <div>
                        <strong>写作时自动语义召回</strong>
                        <p>生成新文章时自动匹配最相关历史观点与素材注入上下文。</p>
                      </div>
                    </li>
                  </ol>
                </div>
              )}
            </aside>
          </div>
        </div>
      </div>
    </WorkspaceLayout>
  )
}
