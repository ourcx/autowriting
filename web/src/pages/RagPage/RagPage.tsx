import {
  fetchJson,
  fetchRagConfig,
  saveRagConfig,
  searchRagWithModel,
  testRagConnection,
  type SyncedRagConfigPayload,
} from "../../utils/apiHelpers"
import { Collapse, Input, SelectField, Textarea } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
/**
 * RAG 知识库工作台  /rag
 * - 顶部全宽索引健康概览条（状态 + 4 项核心指标 + 一键重建）
 * - 左栏：与「AI 平台配置 → 向量知识库 RAG」双向实时同步的远端 Embedding + 智谱云知识库（已下线本地模型）
 * - 右栏：语义召回调试台（即时检索 + 相似度条 + 召回机制简明引导）
 */
import { useCallback, useEffect, useState, useRef } from 'react'
import { Link } from 'react-router-dom'
import {
  Database, RefreshCw, Search,
  FileText, Layers, BookOpen, AlertCircle, CheckCircle,
  ExternalLink, Zap, Cloud, SlidersHorizontal,
  KeyRound, Trash2, Check, Loader2, ShieldCheck, XCircle,
} from 'lucide-react'
import { toast } from '../../components/Toast/Toast'
import WorkspaceLayout from '../../layouts/WorkspaceLayout'
import { fetchServerStatus } from '../../store/useConfigStore'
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
  legacyLocalIndex?: boolean
  ragReady?: boolean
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

type RagConfigTab = 'remote' | 'cloud'

const TYPE_CONFIG: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  article:         { label: '往期文章',   color: 'peach',    icon: <FileText size={13} /> },
  task:            { label: '任务参考',   color: 'lavender', icon: <Layers size={13} /> },
  materials:       { label: '素材参考',   color: 'ochre',    icon: <BookOpen size={13} /> },
  task_sub:        { label: '任务参考',   color: 'lavender', icon: <Layers size={13} /> },
  zhipu_knowledge: { label: '智谱云知识库', color: 'mint',   icon: <Database size={13} /> },
}

const REMOTE_PRESETS = [
  {
    id: 'zhipu',
    label: '智谱 Embedding-3',
    url: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'embedding-3',
    dims: '2048',
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow BAAI/bge-m3',
    url: 'https://api.siliconflow.cn/v1',
    model: 'BAAI/bge-m3',
    dims: '',
  },
  {
    id: 'openai-small',
    label: 'OpenAI text-embedding-3-small',
    url: 'https://api.openai.com/v1',
    model: 'text-embedding-3-small',
    dims: '',
  },
] as const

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
  const [configTab, setConfigTab] = useState<RagConfigTab>('remote')

  // ── 与 /admin?tab=ai 同步的服务端 RAG 配置 ───────────────────────────────────
  const [syncedConfig, setSyncedConfig] = useState<SyncedRagConfigPayload | null>(null)
  const [configLoading, setConfigLoading] = useState(true)
  const [savingConfig, setSavingConfig] = useState(false)
  const [testingConn, setTestingConn] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null)

  const [embKeyInput, setEmbKeyInput] = useState('')
  const [clearEmbKey, setClearEmbKey] = useState(false)
  const [zhipuKeyInput, setZhipuKeyInput] = useState('')
  const [clearZhipuKey, setClearZhipuKey] = useState(false)
  const [embUrl, setEmbUrl] = useState('https://open.bigmodel.cn/api/paas/v4')
  const [embModel, setEmbModel] = useState('embedding-3')
  const [embDims, setEmbDims] = useState('')
  const [embInstr, setEmbInstr] = useState('')
  const [embBatchSize, setEmbBatchSize] = useState('8')
  const [embBatchDelay, setEmbBatchDelay] = useState('300')

  const [knowledgeMode, setKnowledgeMode] = useState<'off' | 'remote' | 'hybrid'>('off')
  const [knowledgeIds, setKnowledgeIds] = useState('')
  const [knowledgeRecall, setKnowledgeRecall] = useState<'embedding' | 'keyword' | 'mixed'>('mixed')
  const [knowledgeRerank, setKnowledgeRerank] = useState(true)
  const [embDirty, setEmbDirty] = useState(false)

  // ── 索引状态 ─────────────────────────────────────────────────────────────────
  const [status, setStatus] = useState<IndexStatus | null>(null)
  const [building, setBuilding] = useState(false)
  const [buildLog, setBuildLog] = useState<{ ok: boolean; msg: string } | null>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // ── 搜索 ─────────────────────────────────────────────────────────────────────
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<RagDoc[] | null>(null)

  const hydrateFromServer = useCallback((payload: SyncedRagConfigPayload) => {
    setSyncedConfig(payload)
    setEmbUrl(payload.rag.embeddingBaseUrl || 'https://open.bigmodel.cn/api/paas/v4')
    setEmbModel(payload.rag.embeddingModel || 'embedding-3')
    setEmbDims(payload.rag.embeddingDimensions || '')
    setEmbInstr(payload.rag.embeddingInstruction || '')
    setEmbBatchSize(payload.rag.embeddingBatchSize || '8')
    setEmbBatchDelay(payload.rag.embeddingBatchDelayMs || '300')
    setKnowledgeMode(payload.rag.zhipuKnowledgeMode || 'off')
    setKnowledgeIds(payload.rag.zhipuKnowledgeIds || '')
    setKnowledgeRecall(payload.rag.zhipuKnowledgeRecallMethod || 'mixed')
    setKnowledgeRerank(payload.rag.zhipuKnowledgeRerank !== false)
    setEmbKeyInput('')
    setClearEmbKey(false)
    setZhipuKeyInput('')
    setClearZhipuKey(false)
    setEmbDirty(false)
  }, [])

  const loadRagConfig = useCallback(async () => {
    setConfigLoading(true)
    try {
      const payload = await fetchRagConfig()
      hydrateFromServer(payload)
    } catch {
      toast.error('读取同步知识库配置失败')
    } finally {
      setConfigLoading(false)
    }
  }, [hydrateFromServer])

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
    void loadRagConfig()
    void fetchStatus()
    return () => { if (pollRef.current) clearInterval(pollRef.current) }
  }, [fetchStatus, loadRagConfig])

  function startPolling() {
    if (pollRef.current) return
    pollRef.current = setInterval(() => { void fetchStatus() }, 1500)
  }

  function mark() {
    setEmbDirty(true)
    setTestResult(null)
  }

  const canEdit = Boolean(syncedConfig?.canEdit)
  const usesZhipuEndpoint = embUrl.includes('open.bigmodel.cn') || /^embedding-[23]$/i.test(embModel)
  const hasSavedEmbKey = Boolean(syncedConfig?.secrets.embeddingApiKey.configured) && !clearEmbKey
  const hasSavedZhipuKey = Boolean(syncedConfig?.secrets.zhipuApiKey.configured) && !clearZhipuKey
  const ragReady = Boolean(syncedConfig?.ragReady) || Boolean(embKeyInput.trim()) || (!syncedConfig?.isolated && usesZhipuEndpoint && hasSavedZhipuKey)
  const cloudReady =
    knowledgeMode !== 'off' &&
    Boolean(knowledgeIds.trim()) &&
    (hasSavedZhipuKey || Boolean(zhipuKeyInput.trim()))

  async function handleSaveConfig() {
    if (!canEdit) {
      toast.warn('仅管理员可修改全站向量配置')
      return
    }
    setSavingConfig(true)
    try {
      const saved = await saveRagConfig({
        rag: {
          embeddingBaseUrl: embUrl.trim(),
          embeddingModel: embModel.trim(),
          embeddingDimensions: embDims.trim(),
          embeddingInstruction: embInstr.trim(),
          embeddingBatchSize: embBatchSize.trim() || '8',
          embeddingBatchDelayMs: embBatchDelay.trim() || '300',
          allowLocalFallback: false,
          zhipuKnowledgeMode: knowledgeMode,
          zhipuKnowledgeIds: knowledgeIds,
          zhipuKnowledgeRecallMethod: knowledgeRecall,
          zhipuKnowledgeRerank: knowledgeRerank,
        },
        ...(embKeyInput.trim() ? { embeddingApiKey: embKeyInput.trim() } : {}),
        ...(clearEmbKey ? { clearEmbeddingApiKey: true } : {}),
        ...(zhipuKeyInput.trim() ? { zhipuKnowledgeApiKey: zhipuKeyInput.trim() } : {}),
        ...(clearZhipuKey ? { clearZhipuKnowledgeApiKey: true } : {}),
      })
      hydrateFromServer(saved)
      void fetchServerStatus()
      void fetchStatus()
      toast.success(
        syncedConfig?.isolated
          ? '个人知识库配置已保存（与管理员及其他用户完全隔离）'
          : '知识库配置已保存，并与「AI 平台配置」实时同步',
      )
    } catch (e: unknown) {
      toast.error('保存失败：' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setSavingConfig(false)
    }
  }

  async function handleTestConnection() {
    if (embDirty) {
      toast.warn('请先点击「保存配置」，再测试连通性')
      return
    }
    setTestingConn(true)
    setTestResult(null)
    try {
      const res = await testRagConnection()
      setTestResult(res)
      if (res.ok) toast.success(res.msg)
      else toast.error(res.msg)
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '测试请求异常'
      setTestResult({ ok: false, msg })
      toast.error(msg)
    } finally {
      setTestingConn(false)
    }
  }

  async function handleBuild() {
    if (!ragReady) {
      toast.error('请先配置远端 Embedding API Key（本地模型已下线）')
      return
    }
    if (embDirty) {
      toast.warn('配置有未保存的改动，请先保存')
      return
    }
    setBuilding(true)
    setBuildLog(null)
    try {
      const data = await fetchJson<{ error?: string }>('/api/rag/index', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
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
    if (!status?.indexed && !cloudReady) {
      toast.error('请先构建索引或启用智谱云知识库')
      return
    }
    if (overrideQuery !== undefined) setQuery(overrideQuery)
    setSearching(true)
    setResults(null)
    try {
      const data = await searchRagWithModel<{ results: RagDoc[] }>({
        query: target,
        topK: 6,
        aiConfig: {},
      })
      setResults(data.results)
    } catch (e: unknown) {
      toast.error('搜索失败：' + (e as Error).message)
    } finally {
      setSearching(false)
    }
  }

  const isBuilding = Boolean(building || status?.building)
  const canBuild = ragReady && !embDirty
  const canSearch = Boolean(status?.indexed || cloudReady)

  const activeSourceLabel = knowledgeMode === 'remote'
    ? (cloudReady ? '仅智谱云' : '云知识库待配置')
    : knowledgeMode === 'hybrid'
      ? (cloudReady ? '远端向量 + 智谱云' : '远端向量索引')
      : '远端向量索引'

  const currentModelSummary = status?.indexed && status.embedMode === 'remote' && status.model && status.model !== 'unknown'
    ? `${status.model.split('/').pop()}${status.dimensions != null ? ` · ${status.dimensions} 维` : ''}`
    : `${embModel || 'embedding-3'}${embDims ? ` · ${embDims} 维` : ''}`

  const footerStatusText = configTab === 'remote'
    ? (ragReady
      ? `${hasSavedEmbKey ? '已托管专用 Embedding Key' : '已复用智谱公共 Key'} · ${embModel || 'embedding-3'}`
      : '尚未配置远端 Embedding Key（本地模型已下线）')
    : (cloudReady
      ? '已就绪 · 文章生成将自动召回云知识片段'
      : knowledgeMode === 'off'
        ? '当前未启用智谱云知识库'
        : '请先在 AI 平台配置智谱公共 Key 并填写知识库 ID')

  return (
    <WorkspaceLayout activePath="/rag" breadcrumb="知识库">
      <div className="rp-root">
        <div className="ws-page rp-page">
          <header className="ws-page-head rp-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">知识库</h1>
            </div>
            {canEdit && !syncedConfig?.isolated && (
              <div className="ws-page-actions">
                <Link to="/admin?tab=ai" className="rp-sync-link">
                  <ShieldCheck size={14} aria-hidden="true" />
                  AI 平台配置
                  <ExternalLink size={12} aria-hidden="true" />
                </Link>
              </div>
            )}
            {syncedConfig?.isolated && (
              <div className="ws-page-actions">
                <span className="rp-topk-pill">个人独立知识库（按账号隔离）</span>
              </div>
            )}
          </header>

          {/* ══ 顶部全宽索引健康概览条 ══ */}
          <section className="rp-hero-card" aria-label="索引状态概览">
            <div className="rp-hero-top">
              <div className="rp-hero-status">
                <div className={`rp-hero-icon ${isBuilding ? 'is-building' : status?.indexed && !status?.legacyLocalIndex ? 'is-ready' : 'is-warn'}`}>
                  {status === null ? (
                    <span className="rp-dot-loading" />
                  ) : isBuilding ? (
                    <RefreshCw size={18} className="rp-spin" />
                  ) : status.indexed && !status.legacyLocalIndex ? (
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
                      {status !== null && !isBuilding && !status.indexed && '尚未建立向量索引'}
                      {status !== null && !isBuilding && status.indexed && status.legacyLocalIndex && '旧本地索引待重建'}
                      {status !== null && !isBuilding && status.indexed && !status.legacyLocalIndex && '远端向量索引已就绪'}
                    </h2>
                    <span className="rp-model-chip">{currentModelSummary}</span>
                  </div>
                  <p className="rp-hero-sub">
                    {status?.building && status.startedAt
                      ? `开始于 ${new Date(status.startedAt).toLocaleTimeString('zh-CN')}`
                      : status?.indexed && status.updatedAt
                        ? `最近更新：${new Date(status.updatedAt).toLocaleString('zh-CN')}`
                        : '扫描服务端文章与素材，通过远端 Embedding API 切片向量化后存入索引供写稿自动召回'}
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
                    !ragReady ? '请先配置远端 Embedding API Key'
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

            {status?.indexed && status?.legacyLocalIndex && !isBuilding && (
              <div className="rp-build-log rp-build-log--warn">
                当前为旧本地索引（已降级为关键词检索），配置下方远端 Embedding 后点击「重新构建」恢复语义检索。
              </div>
            )}

            {status?.indexed && status?.needsRebuild && !status?.legacyLocalIndex && !isBuilding && (
              <div className="rp-build-log rp-build-log--warn">
                当前索引为旧版本格式（缺少 meta），建议点右上角「重新构建」生成完整索引。
              </div>
            )}

            {buildLog && !isBuilding && (
              <div className={`rp-build-log${buildLog.ok ? '' : ' rp-build-log--error'}`}>
                {buildLog.msg}
              </div>
            )}
          </section>

          {/* ══ 主工作区双栏（左：远端 Embedding + 云知识库 / 右：实时召回调试台） ══ */}
          <div className="rp-workbench">
            <section className="rp-panel rp-config-panel" aria-label="向量与召回配置">
              <div className="rp-panel-head">
                <h2 className="rp-panel-title">向量与召回配置</h2>
                {embDirty && canEdit && <span className="rp-badge-dirty">未保存</span>}
                {!canEdit && <span className="rp-topk-pill">平台托管</span>}
              </div>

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
                  远端 Embedding
                  <span className={`rp-tab-dot ${ragReady ? 'rp-tab-dot--ok' : 'rp-tab-dot--warn'}`} />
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
                {configLoading ? (
                  <div className="rp-loading-state">正在同步平台知识库配置…</div>
                ) : configTab === 'remote' ? (
                  <div className="rp-config-card">
                    {canEdit && (
                      <div className="rp-preset-pills" aria-label="快捷模型预设">
                        {REMOTE_PRESETS.map(preset => {
                          const active = embModel === preset.model && embUrl.includes(new URL(preset.url).hostname)
                          return (
                            <Button
                              variant="plain"
                              type="button"
                              key={preset.id}
                              className={`rp-preset-pill${active ? ' rp-preset-pill--active' : ''}`}
                              onClick={() => {
                                setEmbUrl(preset.url)
                                setEmbModel(preset.model)
                                setEmbDims(preset.dims)
                                mark()
                              }}
                            >
                              {preset.label}
                            </Button>
                          )
                        })}
                      </div>
                    )}

                    <div className="rp-field-grid">
                      <div className="rp-field rp-field--span2">
                        <div className="rp-field-label-row">
                          <label className="rp-field-label" htmlFor="rp-emb-key">
                            Embedding API Key
                          </label>
                          <span className={`rp-secret-badge ${clearEmbKey ? 'is-clearing' : hasSavedEmbKey ? 'is-set' : ''}`}>
                            <KeyRound size={11} aria-hidden="true" />
                            {clearEmbKey
                              ? '保存后将清除'
                              : hasSavedEmbKey
                                ? `已保存 (${syncedConfig?.secrets.embeddingApiKey.masked})`
                                : !syncedConfig?.isolated && usesZhipuEndpoint && hasSavedZhipuKey
                                  ? `复用智谱公共 Key (${syncedConfig?.secrets.zhipuApiKey.masked})`
                                  : '未配置'}
                          </span>
                        </div>
                        <div className="rp-secret-row">
                          <Input
                            id="rp-emb-key"
                            className="rp-input rp-input-mono"
                            type="password"
                            autoComplete="new-password"
                            disabled={!canEdit}
                            placeholder={
                              !canEdit
                                ? '由管理员在服务端加密托管'
                                : hasSavedEmbKey
                                  ? '留空保持原密钥不变，输入新值可覆盖'
                                  : !syncedConfig?.isolated && usesZhipuEndpoint && hasSavedZhipuKey
                                    ? '留空将自动复用智谱公共 Key'
                                    : 'sk-...'
                            }
                            value={embKeyInput}
                            onChange={e => {
                              setEmbKeyInput(e.target.value)
                              if (e.target.value.trim()) setClearEmbKey(false)
                              mark()
                            }}
                          />
                          {canEdit && syncedConfig?.secrets.embeddingApiKey.configured && (
                            <Button
                              variant="plain"
                              type="button"
                              className={`rp-clear-btn${clearEmbKey ? ' is-active' : ''}`}
                              onClick={() => {
                                setClearEmbKey(v => !v)
                                setEmbKeyInput('')
                                mark()
                              }}
                              title={clearEmbKey ? '撤销清除' : '清除该密钥'}
                              aria-label={clearEmbKey ? '撤销清除 Embedding Key' : '清除 Embedding Key'}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="rp-field">
                        <label className="rp-field-label" htmlFor="rp-emb-url">Base URL</label>
                        <Input
                          id="rp-emb-url"
                          className="rp-input rp-input-mono"
                          disabled={!canEdit}
                          placeholder="https://open.bigmodel.cn/api/paas/v4"
                          value={embUrl}
                          onChange={e => { setEmbUrl(e.target.value); mark() }}
                        />
                      </div>

                      <div className="rp-field">
                        <label className="rp-field-label" htmlFor="rp-emb-model">模型</label>
                        <Input
                          id="rp-emb-model"
                          className="rp-input rp-input-mono"
                          disabled={!canEdit}
                          placeholder="embedding-3 / BAAI/bge-m3"
                          value={embModel}
                          onChange={e => { setEmbModel(e.target.value); mark() }}
                        />
                      </div>
                    </div>

                    <Collapse
                      className="rp-advanced-collapse"
                      label={<><SlidersHorizontal size={13} aria-hidden="true" /> 高级参数（维度、Instruction 与限流）</>}
                    >
                      <div className="rp-advanced-body">
                        <div className="rp-field-grid">
                          <div className="rp-field">
                            <label className="rp-field-label" htmlFor="rp-emb-dims">输出维度（可选）</label>
                            <Input
                              id="rp-emb-dims"
                              className="rp-input rp-input-mono"
                              type="number"
                              disabled={!canEdit}
                              placeholder="如 1024 或 2048"
                              value={embDims}
                              onChange={e => { setEmbDims(e.target.value); mark() }}
                            />
                          </div>

                          <div className="rp-field">
                            <label className="rp-field-label" htmlFor="rp-emb-instr">Instruction（可选）</label>
                            <Input
                              id="rp-emb-instr"
                              className="rp-input"
                              disabled={!canEdit}
                              placeholder="如：检索相关往期文章"
                              value={embInstr}
                              onChange={e => { setEmbInstr(e.target.value); mark() }}
                            />
                          </div>

                          <div className="rp-field">
                            <label className="rp-field-label">批并发数</label>
                            <Input
                              className="rp-input rp-input-mono"
                              type="number"
                              min={1}
                              max={128}
                              disabled={!canEdit}
                              value={embBatchSize}
                              onChange={e => { setEmbBatchSize(e.target.value); mark() }}
                            />
                          </div>

                          <div className="rp-field">
                            <label className="rp-field-label">批次延迟 (ms)</label>
                            <Input
                              className="rp-input rp-input-mono"
                              type="number"
                              min={0}
                              max={10000}
                              disabled={!canEdit}
                              value={embBatchDelay}
                              onChange={e => { setEmbBatchDelay(e.target.value); mark() }}
                            />
                          </div>
                        </div>
                      </div>
                    </Collapse>

                    {testResult && (
                      <div className={`rp-build-log${testResult.ok ? '' : ' rp-build-log--error'}`}>
                        <span className="rp-test-inline">
                          {testResult.ok ? <CheckCircle size={14} /> : <XCircle size={14} />}
                          {testResult.msg}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rp-config-card">
                    <div className="rp-field-grid">
                      <div className="rp-field">
                        <label className="rp-field-label">
                          召回模式
                          <span className="rp-field-hint">参与文章生成与右侧检索测试</span>
                        </label>
                        <SelectField
                          className="rp-input"
                          disabled={!canEdit}
                          value={knowledgeMode}
                          onChange={event => { setKnowledgeMode(event.target.value as typeof knowledgeMode); mark() }}
                        >
                          <option value="off">关闭，仅使用远端向量索引</option>
                          <option value="remote">仅智谱云知识库</option>
                          <option value="hybrid">智谱云知识库 + 远端向量索引</option>
                        </SelectField>
                      </div>
                      <div className="rp-field">
                        <label className="rp-field-label">检索方式</label>
                        <SelectField
                          className="rp-input"
                          value={knowledgeRecall}
                          onChange={event => { setKnowledgeRecall(event.target.value as typeof knowledgeRecall); mark() }}
                          disabled={!canEdit || knowledgeMode === 'off'}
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
                          disabled={!canEdit || knowledgeMode === 'off'}
                        />
                      </div>
                      {syncedConfig?.isolated && (
                        <div className="rp-field rp-field--span2">
                          <div className="rp-field-label-row">
                            <label className="rp-field-label" htmlFor="rp-zhipu-kb-key">
                              个人智谱知识库 API Key
                            </label>
                            <span className={`rp-secret-badge ${clearZhipuKey ? 'is-clearing' : hasSavedZhipuKey ? 'is-set' : ''}`}>
                              <KeyRound size={11} aria-hidden="true" />
                              {clearZhipuKey
                                ? '保存后将清除'
                                : hasSavedZhipuKey
                                  ? `已保存 (${syncedConfig?.secrets.zhipuApiKey.masked})`
                                  : '未配置（不继承管理员 Key）'}
                            </span>
                          </div>
                          <div className="rp-secret-row">
                            <Input
                              id="rp-zhipu-kb-key"
                              className="rp-input rp-input-mono"
                              type="password"
                              autoComplete="new-password"
                              disabled={!canEdit || knowledgeMode === 'off'}
                              placeholder={hasSavedZhipuKey ? '留空保持原密钥不变，输入新值可覆盖' : '填写你自己的智谱 API Key'}
                              value={zhipuKeyInput}
                              onChange={e => {
                                setZhipuKeyInput(e.target.value)
                                if (e.target.value.trim()) setClearZhipuKey(false)
                                mark()
                              }}
                            />
                            {canEdit && syncedConfig?.secrets.zhipuApiKey.configured && (
                              <Button
                                variant="plain"
                                type="button"
                                className={`rp-clear-btn${clearZhipuKey ? ' is-active' : ''}`}
                                onClick={() => {
                                  setClearZhipuKey(v => !v)
                                  setZhipuKeyInput('')
                                  mark()
                                }}
                                title={clearZhipuKey ? '撤销清除' : '清除该密钥'}
                                aria-label={clearZhipuKey ? '撤销清除智谱知识库 Key' : '清除智谱知识库 Key'}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                      <label className="rp-checkbox-card rp-field--span2">
                        <Input
                          type="checkbox"
                          checked={knowledgeRerank}
                          onChange={event => { setKnowledgeRerank(event.target.checked); mark() }}
                          disabled={!canEdit || knowledgeMode === 'off'}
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
                <span className={`rp-config-status${configTab === 'remote' && !ragReady ? ' rp-config-status--warn' : ''}`}>
                  {footerStatusText}
                </span>
                {canEdit && (
                  <div className="rp-footer-btns">
                    {configTab === 'remote' && (
                      <Button
                        variant="secondary"
                        type="button"
                        onClick={() => void handleTestConnection()}
                        disabled={testingConn || savingConfig}
                      >
                        {testingConn ? <Loader2 size={14} className="rp-spin" /> : <Check size={14} />}
                        测试连通
                      </Button>
                    )}
                    <Button
                      variant="brand"
                      type="button"
                      onClick={() => void handleSaveConfig()}
                      disabled={!embDirty || savingConfig}
                    >
                      {savingConfig ? '保存中…' : '保存并同步'}
                    </Button>
                  </div>
                )}
              </footer>
            </section>

            {/* ── 右栏：语义召回调试台 ── */}
            <aside className="rp-panel rp-search-panel" aria-label="相似度搜索测试">
              <div className="rp-panel-head">
                <h2 className="rp-panel-title">相似度搜索测试</h2>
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
                  <Search size={18} aria-hidden="true" />
                  <span>输入主题或观点，检验写稿时的语义召回结果</span>
                </div>
              )}
            </aside>
          </div>
        </div>
      </div>
    </WorkspaceLayout>
  )
}
