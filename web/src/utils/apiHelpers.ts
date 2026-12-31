/* ============================================================
 * apiHelpers.ts — 前端 API 请求公共工具函数
 * ============================================================ */

import type { RadarAction, RadarPage, RadarStudy, RadarView } from "../../shared/radarLibrary"
import { comicOpenAiImageKey, type ClosingComicPreview } from "../../shared/closingComic"
import axios, { AxiosError } from 'axios'
import { browserArticleModel, browserCoverModel, browserEmbeddingModel, withBrowserModel } from './browserModel'
import { AIConfig, aiRequestConfig, deepSeekKeyHeaders, loadGenCliPairingCode } from './aiConfig'
import type { TitleSuggestionItem, TitleSuggestionResult } from '../../shared/titleSuggestions'
import type { ArticleWorkflow, ArticleWorkflowEvent, ArticleWorkflowStage } from '../../shared/articleWorkflow'
import type { CandidateInput, CandidateEvent, GenerationCandidate } from '../../shared/generationCandidate'
import type { WechatAnalyticsSnapshot } from '../../shared/wechatAnalytics'
import type {
  DistilledRulesResult,
  EvergreenCandidate,
  HotTrendItem,
  HotTrendPlatform,
  RadarFeedItem,
  RadarPitchCard,
  RadarSource,
} from '../../shared/growthEngine'
import type { VoiceOutputMode } from '../../shared/voiceTranscript'
import type {
  EditorialCalendarArticle,
  EditorialScheduleItem,
  EditorialSchedulePlatform,
  EditorialScheduleStatus,
  PodcastMode,
  PodcastScriptResult,
} from '../../shared/editorialStudio'
import type { WechatBrowserPublishOptions } from '../../shared/wechatPublish'
import type { YuanbaoSearchResult } from '../../shared/yuanbaoSearch'
import type {
  ImageProviderCatalogItem,
  PlatformImageProvider,
  PlatformRagConfig,
  SecretStatus,
} from '../../shared/platformAiConfig'
import {
  normalizeCreatorWritingProfile,
  normalizeCreatorPersona,
  type CreatorFeedbackLayer,
  type CreatorPersona,
  type CreatorWritingProfile,
} from '../../shared/contentProduction'

export interface WechatAccount {
  nickname: string
  headimgurl: string | null
  fans_count: number | null
  fans_limited: boolean
  account_type: 'service' | 'subscription'
  verify_type: number
  principal: string | null
  limited: boolean
}

export interface ToutiaoAccount {
  nickname: string
  avatar_url: string | null
  description: string | null
  followers_count: number | null
  total_reads: number | null
  total_income: number | null
  data_note: string | null
  cached: boolean
  cached_at: string
}

export interface XiaohongshuPublishRecord {
  id: string
  title: string
  content: string
  contentType: "image_note" | "article"
  imageCount: number
  status: "publishing" | "published" | "failed"
  noteUrl: string | null
  errorMessage: string | null
  createdAt: string
  publishedAt: string | null
}

export type WechatCollectorProvider = "tikhub" | "dajiala"
export type WechatCollectorSort = "default" | "latest" | "hot"
export type WechatCollectorTimeRange = "all" | "day" | "week" | "half_year"

export interface WechatCollectorSearchResult {
  title: string
  snippet: string
  url: string
  source: string
  publishedAt: string
  provider: WechatCollectorProvider
}

export interface WechatCollectorSearchResponse {
  results: WechatCollectorSearchResult[]
  cursor: string
  hasMore: boolean
  total: number | null
}

export interface MaterialSearchResult {
  title: string
  snippet: string
  url: string
  source: string
  engine?: string
  datePublished?: string
}

// ── 从 axios/fetch 错误中提取可读的错误信息 ──
export function extractErrorMessage(err: unknown, fallback = '请求失败，请稍后重试'): string {
  if (err instanceof AxiosError) {
    return err.response?.data?.error
      || err.response?.data?.message
      || err.message
      || fallback
  }
  if (err instanceof Error) return err.message
  return fallback
}

// ── 判断用户本地配置是否已填写 API Key ──
export function isLocalApiKeyConfigured(cfg: AIConfig): boolean {
  if (cfg.articleProvider === 'deepseek') return Boolean(Object.keys(deepSeekKeyHeaders(cfg.deepseekApiKey)).length)
  if (cfg.articleProvider === 'maas') return !!cfg.maasApiKey
  if (cfg.articleProvider === 'zhipu') return Boolean(cfg.articleApiKey || cfg.zhipuApiKey)
  return !!cfg.articleApiKey
}

// ── 判断本地封面 Key 是否已配置 ──
export function isLocalCoverKeyConfigured(cfg: AIConfig): boolean {
  if (cfg.coverProvider === 'local') return true
  if (cfg.coverProvider === 'openrouter') return Boolean(cfg.openrouterApiKey)
  if (cfg.coverProvider === 'gencli') return Boolean(loadGenCliPairingCode())
  if (cfg.coverProvider === 'doubao') return Boolean(cfg.doubaoApiKey && cfg.doubaoModel)
  if (cfg.coverProvider === 'zhipu') return Boolean(cfg.zhipuImageApiKey || cfg.zhipuApiKey)
  if (['siliconflow', 'z-image', 'qwen-edit'].includes(cfg.coverProvider)) return Boolean(cfg.siliconflowApiKey)
  return !!cfg.coverApiKey
}

// ── 保存文章到后端 ──
export async function saveArticle(articleId: string, data: {
  task?: string
  materials?: string
  article?: string
  title?: string
  articleToutiao?: string
  xiaohongshuTitle?: string
  selectedCandidateId?: string
  expectedArticle?: string
}): Promise<{ workflow?: ArticleWorkflow }> {
  const response = await axios.post(`/api/articles/${articleId}`, data)
  return response.data as { workflow?: ArticleWorkflow }
}

function postArticleModel<T = unknown>(url: string, data: object, config: AIConfig, timeout?: number) {
  return withBrowserModel(browserArticleModel({ ...config }), undefined, headers =>
    axios.post<T>(url, data, { timeout, headers: { ...deepSeekKeyHeaders(), ...headers } }))
}

// ── 生成文章 ──
export async function generateArticle(
  articleId: string,
  task: string,
  materials: string,
  aiConfig: AIConfig,
): Promise<string> {
  const res = await postArticleModel<{ article: string }>(`/api/articles/${articleId}/generate`, {
    task,
    materials,
    aiConfig: aiRequestConfig(aiConfig),
  }, aiConfig)
  return res.data.article
}

// ── 获取单篇文章 ──
export async function fetchArticle(articleId: string) {
  const res = await axios.get(`/api/articles/${articleId}`)
  return res.data as {
    task: string
    materials: string
    article: string
    title: string
    articleToutiao: string
    xiaohongshuTitle: string
    workflow: ArticleWorkflow
  }
}

// ── 获取文章列表 ──
export async function fetchArticleList() {
  const res = await axios.get('/api/articles')
  return res.data as Array<{
    id: string
    date: string
    title: string
    status: ArticleWorkflowStage
    createdAt: string
  }>
}

export async function searchWechatArticles(input: {
  provider: WechatCollectorProvider
  query: string
  sort: WechatCollectorSort
  publishTime: WechatCollectorTimeRange
  cursor?: string
  page?: number
}): Promise<WechatCollectorSearchResponse> {
  const response = await axios.post<WechatCollectorSearchResponse>('/api/materials/wechat-search', input)
  return response.data
}

export async function searchYuanbaoMaterials(query: string, signal: AbortSignal): Promise<YuanbaoSearchResult> {
  const response = await axios.post<YuanbaoSearchResult>('/api/materials/yuanbao-search', { query }, { signal })
  return response.data
}

export async function fetchWechatArticle(input: {
  provider: WechatCollectorProvider
  url: string
}): Promise<{
  title: string
  content: string
  url: string
  source: string
  publishedAt: string
}> {
  const response = await axios.post('/api/materials/wechat-article', input)
  return response.data as {
    title: string
    content: string
    url: string
    source: string
    publishedAt: string
  }
}

export async function fetchMaterialUrl(url: string, jinaApiKey: string): Promise<{
  content: string
  url: string
  method: string
}> {
  const response = await axios.post('/api/materials/fetch-url', { url, jinaApiKey })
  return response.data as { content: string; url: string; method: string }
}

export async function parseMaterialFile(
  file: File,
  mode: 'document' | 'handwriting',
  apiKey: string,
): Promise<{ title: string; content: string; method: string }> {
  const form = new FormData()
  form.append('file', file)
  form.append('mode', mode)
  if (apiKey) form.append('apiKey', apiKey)
  const response = await axios.post('/api/materials/parse-file', form)
  return response.data as { title: string; content: string; method: string }
}

export async function searchMaterials(input: {
  query: string
  provider: AIConfig['searchProvider']
  engine: string
  num: number
  searxngUrl?: string
  apiKey?: string
  glmApiKey?: string
}): Promise<{ results: MaterialSearchResult[] }> {
  const response = await axios.post('/api/materials/search', input)
  return response.data as { results: MaterialSearchResult[] }
}

export async function fetchMaterialUrls(urls: string[], jinaApiKey: string): Promise<{
  results: Array<{ url: string; content: string; ok: boolean; error?: string }>
}> {
  const response = await axios.post('/api/materials/fetch-url-batch', { urls, jinaApiKey })
  return response.data as {
    results: Array<{ url: string; content: string; ok: boolean; error?: string }>
  }
}

export async function appendArticleMaterials(articleId: string, content: string): Promise<void> {
  await axios.post(`/api/materials/${encodeURIComponent(articleId)}/save`, {
    content,
    mode: 'append',
  })
}

export async function recordArticleWorkflowEvent(
  articleId: string,
  event: ArticleWorkflowEvent,
  metadata?: {
    platforms?: Array<'wechat' | 'toutiao'>
    referenceArticleIds?: string[]
    promptIds?: string[]
    templateId?: string
  },
): Promise<ArticleWorkflow> {
  const response = await axios.post(`/api/articles/${articleId}/workflow`, { event, metadata })
  return response.data as ArticleWorkflow
}

export interface ProductionInsights {
  audienceEvidence: {
    period: { start: string; end: string }
    collectedAt: string
    sampleSize: number
    highAttention: Array<{ id: string; title: string; reads: number; rank: number; localArticleId?: string | null }>
    lowAttention: Array<{ id: string; title: string; reads: number; rank: number; localArticleId?: string | null }>
  } | null
  creatorExperiences?: Array<{
    articleId: string
    candidateId?: string
    layer: CreatorFeedbackLayer
    note: string
    retainedExpressions: string[]
    retainedParagraphs: number
    changedParagraphs: number
    updatedAt: string
  }>
  sampleSize: number
  topArticles: Array<{
    articleId: string
    title: string
    platform: 'wechat' | 'toutiao' | 'xiaohongshu'
    composite: number
    views: number | null
    characters: number
    templateId: string | null
    promptIds: string[]
    referenceArticleIds: string[]
  }>
  patterns: {
    bestPlatform: { platform: 'wechat' | 'toutiao' | 'xiaohongshu'; average: number } | null
    averageTitleCharacters: number | null
    averageArticleCharacters: number | null
  }
  generationUsesPerformanceExamples: boolean
}

export async function fetchProductionInsights(): Promise<ProductionInsights> {
  const response = await axios.get('/api/articles/production-insights')
  return response.data as ProductionInsights
}

export interface WorkflowMetrics {
  sampleSize: number
  medianMinutes: number | null
  medianActiveMinutes: number | null
  activeSampleSize: number
  reworkCount: number
}

export async function fetchArticleWorkflowMetrics(): Promise<WorkflowMetrics> {
  const response = await axios.get('/api/articles/workflow-metrics')
  return response.data as WorkflowMetrics
}

export async function recordEditingActivity(articleId: string, sessionId: string, totalMs: number): Promise<void> {
  await axios.post(`/api/articles/${encodeURIComponent(articleId)}/activity`, { sessionId, totalMs })
}

export async function saveCreatorFeedback(
  articleId: string,
  layer: CreatorFeedbackLayer,
  note: string,
  retainedExpressions: string[],
): Promise<ArticleWorkflow> {
  return (await axios.post<ArticleWorkflow>(`/api/articles/${encodeURIComponent(articleId)}/feedback`, {
    layer,
    note,
    retainedExpressions,
  })).data
}

export async function generateArticleOutline(articleId: string, task: string, aiConfig: AIConfig): Promise<string> {
  const response = await postArticleModel<{ outline: string }>(`/api/articles/${encodeURIComponent(articleId)}/outline`, { task, aiConfig: aiRequestConfig(aiConfig) }, aiConfig)
  return response.data.outline
}

export async function refineArticleMaterials(articleId: string, materials: string, task: string, aiConfig: AIConfig): Promise<string> {
  const response = await postArticleModel<{ refined: string }>(`/api/articles/${encodeURIComponent(articleId)}/refine-materials`, { materials, task, aiConfig: aiRequestConfig(aiConfig) }, aiConfig)
  return response.data.refined
}

export async function confirmWechatDraft(articleId: string, input: { mediaId?: string; confirmedAbsent?: boolean }, headers: Record<string, string>): Promise<ArticleWorkflow> {
  return (await axios.post<ArticleWorkflow>("/api/wechat/draft/confirm", { articleId, ...input }, { headers })).data
}

export interface WechatAnalyticsState {
  status: "idle" | "collecting" | "succeeded" | "failed"
  lastAttemptAt?: string
  lastSuccessAt?: string
  nextRunAt?: string
  message?: string
}

export interface DashboardAutoRefreshConfig {
  enabled: boolean
  intervalHours: number
  autoAgentInsight: boolean
}

export interface DashboardAgentInsight {
  summary: string
  highlights: string[]
  opportunities: string[]
  ragConnections: Array<{ title: string; note: string }>
  /** 涨跌拆解（确定性计算） */
  changeBreakdown?: string[]
  /** AI 对涨跌原因的解释 */
  changeReasons?: string[]
  /** 推荐选题，来自选题雷达的新线索 */
  nextTopics: Array<{ title: string; reason: string; sourceTitle?: string; sourceUrl?: string }>
  ragUsedCount: number
  agentModelUsed: boolean
  snapshotCollectedAt: string | null
  generatedAt: string
  version?: number
}

export interface WechatAnalyticsResponse {
  snapshots: WechatAnalyticsSnapshot[]
  state: WechatAnalyticsState
  autoConfig?: DashboardAutoRefreshConfig
  agentInsight?: DashboardAgentInsight | null
}

export async function fetchWechatAnalytics(): Promise<WechatAnalyticsResponse> {
  return (await axios.get("/api/wechat-analytics")).data
}

export async function updateWechatAnalyticsAutoConfig(
  patch: Partial<DashboardAutoRefreshConfig>,
): Promise<DashboardAutoRefreshConfig> {
  return (await axios.put("/api/wechat-analytics/auto-config", patch)).data
}

export async function generateWechatAgentInsight(
  aiConfig?: Record<string, unknown>,
): Promise<DashboardAgentInsight> {
  return (await axios.post("/api/wechat-analytics/agent-insight", { aiConfig }, { timeout: 60000 })).data
}

export async function importWechatAnalytics(snapshot: WechatAnalyticsSnapshot): Promise<WechatAnalyticsSnapshot> {
  return (await axios.post("/api/wechat-analytics", snapshot)).data
}

import type {
  WechatQrPollResponse,
  WechatQrStartResponse,
  WechatSessionPublicStatus,
} from "../../shared/wechatSession"
import type { WechatPublishConfig } from "../../shared/wechatPublish"

export async function fetchWechatPublishConfig(): Promise<WechatPublishConfig> {
  return (await axios.get<WechatPublishConfig>("/api/wechat/publish-config")).data
}

export async function saveWechatPublishConfig(config: WechatPublishConfig): Promise<WechatPublishConfig> {
  return (await axios.put<WechatPublishConfig>("/api/wechat/publish-config", config)).data
}

export async function composeWechatNewspic(input: {
  topic: string
  rawNotes: string
  imageCount: number
  aiConfig?: Record<string, unknown>
}): Promise<{ title: string; content: string; tags: string[]; ragUsedCount: number }> {
  return (await axios.post("/api/wechat/newspic/compose", input, { timeout: 60000 })).data
}

export async function pushWechatNewspicDraft(
  input: {
    title: string
    content: string
    imageMediaIds: string[]
    needOpenComment: boolean
    onlyFansCanComment: boolean
  },
  headers: Record<string, string>,
): Promise<{ mediaId: string; imageCount: number }> {
  return (await axios.post("/api/wechat/newspic/draft", input, { headers, timeout: 25000 })).data
}

export async function fetchWechatSessionStatus(): Promise<WechatSessionPublicStatus> {
  const response = await axios.get<{ session: WechatSessionPublicStatus }>("/api/wechat-session")
  return response.data.session
}

export async function startWechatQrLogin(): Promise<WechatQrStartResponse> {
  const response = await axios.post<WechatQrStartResponse>("/api/wechat-session/qr/start")
  return response.data
}

export async function pollWechatQrLogin(loginId: string): Promise<WechatQrPollResponse> {
  const response = await axios.get<WechatQrPollResponse>(`/api/wechat-session/qr/${encodeURIComponent(loginId)}`)
  return response.data
}

export async function cancelWechatQrLogin(loginId: string): Promise<void> {
  await axios.post(`/api/wechat-session/qr/${encodeURIComponent(loginId)}/cancel`)
}

export async function importWechatSessionCookies(
  cookies: string,
  options: { verify?: boolean; accountName?: string } = {},
): Promise<WechatSessionPublicStatus> {
  const response = await axios.post<{ session: WechatSessionPublicStatus }>("/api/wechat-session/import", {
    cookies,
    verify: options.verify ?? true,
    ...(options.accountName ? { accountName: options.accountName } : {}),
  })
  return response.data.session
}

export async function triggerWechatSessionKeepAlive(): Promise<{
  ok: boolean
  status: string
  renewedCookies: number
  message: string
  session: WechatSessionPublicStatus
}> {
  const response = await axios.post("/api/wechat-session/keepalive")
  return response.data
}

export async function updateWechatSessionSettings(input: {
  keepAliveEnabled?: boolean
  keepAliveIntervalHours?: number
}): Promise<WechatSessionPublicStatus> {
  const response = await axios.patch<{ session: WechatSessionPublicStatus }>("/api/wechat-session/settings", input)
  return response.data.session
}

export async function deleteWechatSession(): Promise<WechatSessionPublicStatus> {
  const response = await axios.delete<{ session: WechatSessionPublicStatus }>("/api/wechat-session")
  return response.data.session
}

import type {
  HostedPlatform,
  PlatformQrPollResponse,
  PlatformQrStartResponse,
  PlatformSessionPublicStatus,
  PlatformSmsSendResponse,
  PlatformSmsVerifyResponse,
} from "../../shared/platformSession"

export async function fetchPlatformSessionStatus(platform: HostedPlatform): Promise<PlatformSessionPublicStatus> {
  const response = await axios.get<{ session: PlatformSessionPublicStatus }>(`/api/platform-session/${platform}`)
  return response.data.session
}

export async function startPlatformQrLogin(platform: HostedPlatform): Promise<PlatformQrStartResponse> {
  const response = await axios.post<PlatformQrStartResponse>(`/api/platform-session/${platform}/qr/start`, {}, { timeout: 35000 })
  return response.data
}

export async function pollPlatformQrLogin(platform: HostedPlatform, loginId: string): Promise<PlatformQrPollResponse> {
  const response = await axios.get<PlatformQrPollResponse>(`/api/platform-session/${platform}/qr/${encodeURIComponent(loginId)}`)
  return response.data
}

export async function cancelPlatformQrLogin(platform: HostedPlatform, loginId: string): Promise<void> {
  await axios.post(`/api/platform-session/${platform}/qr/${encodeURIComponent(loginId)}/cancel`)
}

export async function sendPlatformSmsCode(platform: HostedPlatform, phone: string): Promise<PlatformSmsSendResponse> {
  const response = await axios.post<PlatformSmsSendResponse>(`/api/platform-session/${platform}/sms/send`, { phone }, { timeout: 35000 })
  return response.data
}

export async function verifyPlatformSmsCode(
  platform: HostedPlatform,
  loginId: string,
  code: string,
): Promise<PlatformSmsVerifyResponse> {
  const response = await axios.post<PlatformSmsVerifyResponse>(
    `/api/platform-session/${platform}/sms/verify`,
    { loginId, code },
    { timeout: 25000 },
  )
  return response.data
}

export async function deletePlatformSession(platform: HostedPlatform): Promise<PlatformSessionPublicStatus> {
  const response = await axios.delete<{ session: PlatformSessionPublicStatus }>(`/api/platform-session/${platform}`)
  return response.data.session
}

export async function collectWechatAnalytics(
  cookies?: string,
  aiConfig?: Record<string, unknown>,
): Promise<{
  snapshot: WechatAnalyticsSnapshot
  state: WechatAnalyticsState
  agentInsight?: DashboardAgentInsight | null
}> {
  const payload = cookies
    ? { cookies, ...(aiConfig ? { aiConfig } : {}) }
    : { useServerSession: true, ...(aiConfig ? { aiConfig } : {}) }
  return (await axios.post("/api/wechat-analytics/collect", payload)).data
}

export async function fetchCreatorWritingProfile(): Promise<CreatorWritingProfile> {
  const response = await axios.get('/api/creator-profile')
  return normalizeCreatorWritingProfile(response.data)
}

export interface PersonaPublishedArticle {
  title: string
  digest: string
  publishedAt?: string
}

export interface CreatorPersonaAnalysis {
  persona: CreatorPersona
  sources: {
    localArticleCount: number
    publishedArticleCount: number
  }
}

export async function fetchWechatPublishedForPersona(
  headers: Record<string, string>,
): Promise<PersonaPublishedArticle[]> {
  const response = await axios.get<{
    items?: Array<{ title?: unknown; digest?: unknown; update_time?: unknown }>
  }>('/api/wechat/published?offset=0&count=20', { headers })
  return (response.data.items || []).flatMap(item => {
    if (typeof item.title !== 'string' || !item.title.trim()) return []
    const timestamp = typeof item.update_time === 'number' ? item.update_time : Number(item.update_time)
    return [{
      title: item.title.trim(),
      digest: typeof item.digest === 'string' ? item.digest.trim() : '',
      ...(Number.isFinite(timestamp) && timestamp > 0
        ? { publishedAt: new Date(timestamp * 1000).toISOString() }
        : {}),
    }]
  })
}

export async function analyzeCreatorPersona(input: {
  aiConfig: AIConfig
  accountInfo: {
    name: string
    description: string
    principal: string
  }
  publishedArticles: PersonaPublishedArticle[]
}): Promise<CreatorPersonaAnalysis> {
  const response = await postArticleModel<CreatorPersonaAnalysis>('/api/creator-profile/persona/analyze', { ...input, aiConfig: aiRequestConfig(input.aiConfig) }, input.aiConfig)
  return {
    persona: normalizeCreatorPersona(response.data.persona),
    sources: response.data.sources,
  }
}

export interface WritingAssetOverview {
  summary: {
    dnaLayersCompleted: number
    memoryCharacters: number
    promptCount: number
    materialArticleCount: number
    candidateCount: number
    completedCandidateCount: number
    confirmedChoiceCount: number
    highPerformanceCount: number
    lowPerformanceCount: number
  }
  recentConfirmedChoices: Array<{
    articleId: string
    candidateId?: string
    layer: CreatorFeedbackLayer
    note: string
    retainedExpressions: string[]
    retainedParagraphs: number
    changedParagraphs: number
    updatedAt: string
  }>
}

export async function fetchWritingAssetOverview(): Promise<WritingAssetOverview> {
  return (await axios.get<WritingAssetOverview>('/api/creator-profile/assets')).data
}

export async function fetchGlobalMemory(): Promise<string> {
  const response = await axios.get<{ value: unknown }>('/api/settings/global_memory')
  return typeof response.data.value === 'string' ? response.data.value : ''
}

export async function saveGlobalMemory(value: string): Promise<void> {
  await axios.put('/api/settings/global_memory', { value })
}

export async function fetchGenerationCandidates(articleId: string): Promise<GenerationCandidate[]> {
  return (await axios.get<GenerationCandidate[]>(`/api/articles/${encodeURIComponent(articleId)}/candidates`)).data
}

export async function createGenerationCandidates(articleId: string, input: CandidateInput): Promise<GenerationCandidate[]> {
  return (await axios.post<GenerationCandidate[]>(`/api/articles/${encodeURIComponent(articleId)}/candidates`, input)).data
}

export function withArticleModelStream<T>(
  path: string, input: object, config: AIConfig, consume: (response: Response) => Promise<T>,
): Promise<T> {
  return withBrowserModel(browserArticleModel({ ...config }), undefined, async headers => {
    const token = localStorage.getItem("auth_token")
    return consume(await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...deepSeekKeyHeaders(), ...headers },
      body: JSON.stringify({ ...input, aiConfig: aiRequestConfig(config) }),
    }))
  })
}

export async function streamGenerationCandidate(
  articleId: string, candidateId: string, aiConfig: Record<string, unknown>,
  signal: AbortSignal, onEvent: (event: CandidateEvent) => void,
): Promise<void> {
  return withBrowserModel([...browserArticleModel(aiConfig), ...browserCoverModel("gpt-image", aiConfig)], signal, async relayHeaders => {
    const token = localStorage.getItem("auth_token")
    const response = await fetch(`/api/articles/${encodeURIComponent(articleId)}/candidates/${encodeURIComponent(candidateId)}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...deepSeekKeyHeaders(), ...relayHeaders },
      body: JSON.stringify({ aiConfig: aiRequestConfig(aiConfig) }), signal,
    })
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error || `HTTP ${response.status}`)
    }
    if (!response.body) throw new Error("浏览器不支持流式响应")
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    let terminal = false
    const consume = (block: string) => {
      const event = block.match(/^event:\s*(.+)$/m)?.[1]?.trim()
      const data = block.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).join("\n")
      if (!event || !data) return
      if (!["candidate", "chunk", "status", "trace", "done", "error"].includes(event)) return
      const payload = JSON.parse(data) as Omit<CandidateEvent, "event">
      onEvent({ ...payload, event: event as CandidateEvent["event"] })
      if (event === "done" || event === "error") terminal = true
    }
    try {
      while (!terminal) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => { void reader.cancel(); reject(new Error("连接长时间没有响应，请重新加载候选稿")) }, 45000)
        })
        const { done, value } = await Promise.race([reader.read(), timeout]).finally(() => clearTimeout(timer))
        buffer += decoder.decode(value, { stream: !done })
        buffer = buffer.replace(/\r\n/g, "\n")
        let boundary = buffer.indexOf("\n\n")
        while (boundary >= 0) {
          consume(buffer.slice(0, boundary))
          buffer = buffer.slice(boundary + 2)
          boundary = buffer.indexOf("\n\n")
        }
        if (done) {
          if (buffer.trim()) consume(buffer)
          break
        }
      }
      if (!terminal) throw new Error("生成连接中断，已收到的内容仍保留，请重新加载或继续生成")
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  })
}

export async function saveCreatorWritingProfile(profile: CreatorWritingProfile): Promise<CreatorWritingProfile> {
  const response = await axios.put('/api/creator-profile', profile)
  return normalizeCreatorWritingProfile(response.data)
}

export async function fetchUploadedArticleImages(articleId: string): Promise<Array<{ src: string; alt: string }>> {
  const response = await axios.get('/api/images/uploaded', { params: { articleId } })
  const rows = Array.isArray(response.data) ? response.data : []
  return rows.flatMap((row: unknown) => {
    if (!row || typeof row !== 'object') return []
    const record = row as Record<string, unknown>
    const src = typeof record.url === 'string' ? record.url : ''
    if (!src) return []
    const alt = typeof record.originalName === 'string'
      ? record.originalName
      : typeof record.original_name === 'string'
        ? record.original_name
        : '文章图片'
    return [{ src, alt }]
  })
}

// ── 删除文章 ──
export async function deleteArticle(articleId: string): Promise<void> {
  await axios.delete(`/api/articles/${articleId}`)
}

export async function fetchWechatAccount(headers: Record<string, string>): Promise<WechatAccount> {
  const response = await axios.get('/api/wechat/account', { headers })
  return response.data as WechatAccount
}

export async function fetchWechatBindingStatus(
  headers: Record<string, string>,
): Promise<{ bound: boolean; appId: string | null }> {
  const response = await axios.get('/api/wechat/status', { headers })
  return response.data as { bound: boolean; appId: string | null }
}

export async function uploadWechatThumb(
  url: string,
  headers: Record<string, string>,
): Promise<string> {
  const response = await axios.post('/api/wechat/upload-thumb', { url }, { headers })
  const mediaId = (response.data as { media_id?: string }).media_id
  if (!mediaId) throw new Error('微信封面上传成功但未返回 media_id')
  return mediaId
}

export async function pushWechatDraft(input: {
  title: string
  content: string
  digest: string
  thumbMediaId?: string
  articleId?: string
  sourceArticle?: string
  templateId?: string
  coverImageUrl?: string
}, headers: Record<string, string>): Promise<{
  media_id: string
  rewritten_images?: number
  failed_images?: Array<{ url: string; error: string }>
}> {
  const response = await axios.post('/api/wechat/draft', {
    title: input.title,
    content: input.content,
    digest: input.digest,
    thumb_media_id: input.thumbMediaId,
    articleId: input.articleId,
    sourceArticle: input.sourceArticle,
    templateId: input.templateId,
    coverImageUrl: input.coverImageUrl,
  }, { headers })
  return response.data as {
    media_id: string
    rewritten_images?: number
    failed_images?: Array<{ url: string; error: string }>
  }
}

export async function publishWechatDraft(input: {
  mediaId: string
  index: number
  cookies?: string
  useServerSession?: boolean
  options: WechatBrowserPublishOptions
}, headers: Record<string, string>): Promise<{
  success: true
  status: "published" | "reviewing"
  title: string
  evidence_count: number
}> {
  const body = input.cookies
    ? { index: input.index, cookies: input.cookies, options: input.options }
    : { index: input.index, useServerSession: input.useServerSession ?? true, options: input.options }
  const response = await axios.post(`/api/wechat/draft/${encodeURIComponent(input.mediaId)}/publish`, body, { headers })
  return response.data as {
    success: true
    status: "published" | "reviewing"
    title: string
    evidence_count: number
  }
}

export async function fetchToutiaoAccount(cookies: string, forceRefresh = false): Promise<ToutiaoAccount> {
  const response = await axios.post('/api/toutiao/account', { cookies, force_refresh: forceRefresh })
  return response.data as ToutiaoAccount
}

export async function publishToutiaoArticle(input: {
  title: string
  content: string
  cookies: string
  coverImageUrl: string | null
}): Promise<{ success: boolean; message: string; url?: string }> {
  try {
    const response = await axios.post('/api/toutiao/publish', input)
    return response.data as { success: boolean; message: string; url?: string }
  } catch (error) {
    const wrapped = new Error(extractErrorMessage(error, '头条发布失败，请到头条号后台核对'))
    Object.defineProperty(wrapped, 'cause', { value: error })
    throw wrapped
  }
}

export async function publishXiaohongshuNote(input: {
  cookies: string
  contentType: "image_note" | "article"
  title: string
  content: string
  imageUrls: string[]
  articleOptions?: {
    summary: string
    templateName: string
    coverType: "with_image" | "without_image"
    showAuthor: boolean
    showReadingTime: boolean
    showSummary: boolean
    finalTitle: string
    topics: string[]
    original: boolean
  }
}): Promise<{ success: boolean; recordId: string; noteUrl: string | null }> {
  const response = await axios.post("/api/xiaohongshu/publish", input)
  return response.data as { success: boolean; recordId: string; noteUrl: string | null }
}

export async function generateXiaohongshuArticleMetadata(input: {
  title: string
  content: string
  aiConfig: AIConfig
}): Promise<{ title: string; summary: string; topics: string[] }> {
  const response = await postArticleModel<{ title: string; summary: string; topics: string[] }>("/api/xiaohongshu/article-metadata", { ...input, aiConfig: aiRequestConfig(input.aiConfig) }, input.aiConfig)
  return response.data
}

export async function fetchXiaohongshuPublishRecords(): Promise<XiaohongshuPublishRecord[]> {
  const response = await axios.get("/api/xiaohongshu/records")
  return (response.data as { records: XiaohongshuPublishRecord[] }).records
}

export async function readH5ArticleImage(src: string, signal: AbortSignal): Promise<string> {
  const blob = await fetchBlob(src, { signal, redirect: "error" })
  if (!blob.type.startsWith("image/")) throw new Error("文章配图已失效，无法导出")
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error("文章配图读取失败"))
    reader.readAsDataURL(blob)
  })
}

export async function uploadLocalImage(file: File, articleId?: string): Promise<{
  id: string
  url: string
  originalName: string
}> {
  const formData = new FormData()
  formData.append("image", file)
  if (articleId) formData.append("articleId", articleId)
  const response = await axios.post("/api/images/upload", formData)
  return response.data as { id: string; url: string; originalName: string }
}

export async function uploadBase64Image(input: {
  data: string
  mimeType: string
  originalName: string
  articleId?: string
}): Promise<{ id: string; url: string; originalName: string }> {
  const response = await axios.post("/api/images/upload-base64", input)
  return response.data as { id: string; url: string; originalName: string }
}

export interface ImageProvidersPayload {
  defaultCoverProvider: PlatformImageProvider
  defaultInlineProvider: PlatformImageProvider | ''
  providers: ImageProviderCatalogItem[]
}

export async function fetchImageProviders(): Promise<ImageProvidersPayload> {
  const response = await axios.get<ImageProvidersPayload>('/api/images/providers')
  return response.data
}

export async function generateCoverImage(input: Record<string, unknown>): Promise<{
  imageUrl: string
  warning?: string
}> {
  try {
    const config = input.aiConfig as Record<string, unknown> | undefined
    const response = await withBrowserModel(browserCoverModel(input.provider, config || {}), undefined, headers =>
      axios.post("/api/generate-cover", input, { timeout: 260000, headers }))
    return response.data as { imageUrl: string; warning?: string }
  } catch (error) {
    throw normalizeApiError(error)
  }
}

async function callLocalGenCli(path: "status" | "generate", code: string, prompt?: string): Promise<Response> {
  if (!code.trim()) throw new Error("请在「AI 配置 → 封面」填写本机配对码。")
  // 浏览器直接访问回环地址。使用原生 fetch，避免传出 Dashy 的登录请求头。
  const init: RequestInit & { targetAddressSpace: "loopback" } = {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    targetAddressSpace: "loopback",
    headers: { "Content-Type": "application/json", "X-Dashy-Pairing": code.trim() },
    body: JSON.stringify(prompt === undefined ? {} : { prompt }),
    signal: AbortSignal.timeout(path === "status" ? 5000 : 415_000),
  }
  let response: Response
  try {
    response = await fetch(`http://127.0.0.1:18472/${path}`, init)
  } catch {
    throw new Error("连不上本机 Gen CLI。请确认终端客户端在运行，并允许浏览器访问本机网络。")
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(data.error || `本机 Gen CLI 请求失败（${response.status}）`)
  }
  return response
}

export async function testLocalGenCli(code: string): Promise<void> {
  const data = await (await callLocalGenCli("status", code)).json() as { ready?: boolean }
  if (!data.ready) throw new Error("本机 Gen CLI 客户端没有就绪。")
}

export async function generateCoverWithLocalGenCli(prompt: string, code: string): Promise<{ imageUrl: string }> {
  const image = await (await callLocalGenCli("generate", code, prompt.trim())).blob()
  if (!/^image\/(?:png|jpeg|webp)$/.test(image.type) || !image.size || image.size > 10 * 1024 * 1024) {
    throw new Error("本机 Gen CLI 返回的图片格式或大小无效。")
  }
  const bitmap = await createImageBitmap(image).catch(() => { throw new Error("浏览器无法解码 Gen CLI 返回的图片。") })
  try {
    // 统一为 JPEG 并缩小到封面尺寸，保持预览刷新和发布时可读取。
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext("2d")
    if (!context) throw new Error("浏览器无法读取 Gen CLI 图片。")
    context.fillStyle = "#fff"
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const imageUrl = canvas.toDataURL("image/jpeg", 0.9)
    if (!imageUrl.startsWith("data:image/jpeg;base64,")) throw new Error("浏览器未能生成封面预览。")
    return { imageUrl }
  } finally {
    bitmap.close()
  }
}

export async function generateOpenRouterCoverInBrowser(prompt: string, apiKey: string): Promise<{
  imageUrl: string
}> {
  if (!apiKey.trim()) {
    throw new Error('请先在 AI 配置中填写 OpenRouter API Key')
  }

  const response = await fetch('https://openrouter.ai/api/v1/images', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'openai/gpt-image-2',
      prompt: prompt.trim(),
      aspect_ratio: '21:9',
      n: 1,
    }),
  })

  const data = await response.json().catch(() => ({})) as {
    data?: Array<{ b64_json?: string }>
    error?: { message?: string }
  }
  if (!response.ok) {
    if (response.status === 403 && /violation of provider terms of service/i.test(data.error?.message || '')) {
      throw new Error('OpenRouter 的服务商条款拒绝了 GPT Image 2 请求（403），请检查模型访问资格')
    }
    throw new Error(data.error?.message || `OpenRouter 图片生成失败（${response.status}）`)
  }

  const encoded = data.data?.[0]?.b64_json
  if (!encoded) throw new Error('OpenRouter 未返回图片')
  return { imageUrl: `data:image/png;base64,${encoded}` }
}

export async function getOpenRouterServerReady(): Promise<boolean> {
  const response = await axios.get<{ openrouterReady?: boolean }>("/api/config/status")
  return Boolean(response.data.openrouterReady)
}

function normalizeRequestHeaders(headers?: HeadersInit): Record<string, string> | undefined {
  if (!headers) return undefined
  return Object.fromEntries(new Headers(headers).entries())
}

function normalizeApiError(error: unknown): Error {
  const message = extractErrorMessage(error)
  if (error instanceof Error) {
    error.message = message
    return error
  }
  return new Error(message)
}

// ── 通用 JSON 请求：统一走 Axios，自动附带登录态 ──
export async function fetchJson<T = unknown>(url: string, init: RequestInit = {}): Promise<T> {
  try {
    const response = await axios.request<T>({
      url,
      method: init.method ?? "GET",
      headers: normalizeRequestHeaders(init.headers),
      data: init.body,
      signal: init.signal ?? undefined,
    })
    return response.data
  } catch (error) {
    throw normalizeApiError(error)
  }
}

// ── 通用 Blob 请求：统一走 Axios，自动附带登录态 ──
export async function fetchBlob(url: string, init: RequestInit = {}): Promise<Blob> {
  try {
    const response = await axios.request<Blob>({
      url,
      method: init.method ?? "GET",
      headers: normalizeRequestHeaders(init.headers),
      data: init.body,
      signal: init.signal ?? undefined,
      responseType: "blob",
      ...(init.redirect && { adapter: "fetch", fetchOptions: { redirect: init.redirect } }),
    })
    return response.data
  } catch (error) {
    throw normalizeApiError(error)
  }
}

export async function searchRagWithModel<T>(input: { query: string; topK: number; aiConfig: Record<string, unknown> }): Promise<T> {
  return withBrowserModel(browserEmbeddingModel(input.aiConfig), undefined, async headers =>
    (await axios.post<T>("/api/rag/search", input, { headers })).data)
}

// ── 连通性测试 ──
export async function testAIConnection(cfg: AIConfig): Promise<{ ok: boolean; msg: string }> {
  if (cfg.articleProvider === "deepseek") {
    try {
      await deepSeekRequest("chat", { confirmedCost: true, prompt: "请只回复「连接正常」。" }, undefined, cfg.deepseekApiKey)
      return { ok: true, msg: "DeepSeek 连接正常" }
    } catch (error) {
      return { ok: false, msg: extractErrorMessage(error, "DeepSeek 连接失败") }
    }
  }
  const isMaas = cfg.articleProvider === 'maas'
  const baseUrl = isMaas ? cfg.maasBaseUrl : cfg.articleBaseUrl
  const apiKey  = isMaas
    ? cfg.maasApiKey
    : cfg.articleProvider === 'zhipu'
      ? cfg.articleApiKey || cfg.zhipuApiKey
      : cfg.articleApiKey
  const model   = isMaas ? 'deepseek-v4-pro' : (cfg.articleModel || 'gpt-4o-mini')

  if (!baseUrl || !apiKey) {
    return { ok: false, msg: '请先填写 API 地址和 Key' }
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (isMaas) {
    headers['api-key'] = apiKey
    headers['x-maas-user-email'] = cfg.maasUserEmail
    headers['x-maas-app-id'] = 'qs-api'
  } else {
    headers['Authorization'] = `Bearer ${apiKey}`
  }

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: '请只回复「连接正常」。' }],
      }),
    })
    if (res.ok) {
      return { ok: true, msg: '连接成功，API Key 有效' }
    }
    const data = await res.json().catch(() => ({}))
    const errMsg = (data as any)?.error?.message || (data as any)?.message || `HTTP ${res.status}`
    return { ok: false, msg: errMsg }
  } catch (e: unknown) {
    return { ok: false, msg: e instanceof Error ? e.message : '网络连接失败，请检查 Base URL' }
  }
}

/** 样式管理统一复用登录请求；未填写本地密钥时保留服务端配置。 */
export async function optimizeWechatCss(
  css: string,
  minify = false,
): Promise<{
  css: string
  valid: boolean
  warnings: string[]
  stats: { inputBytes: number; outputBytes: number; elapsedMs: number }
}> {
  const response = await axios.post("/api/style/optimize-css", { css, minify })
  return response.data as {
    css: string
    valid: boolean
    warnings: string[]
    stats: { inputBytes: number; outputBytes: number; elapsedMs: number }
  }
}

export async function recommendArticleStyles(
  query: string,
  aiConfig?: Record<string, unknown>,
): Promise<{
  recommendations: Array<{ id: string; name: string; reason: string }>
  ragUsedCount: number
}> {
  const response = await axios.post("/api/recommend-style", { query, aiConfig }, { timeout: 45000 })
  return response.data as {
    recommendations: Array<{ id: string; name: string; reason: string }>
    ragUsedCount: number
  }
}

export async function generateArticleStyle(prompt: string, baseCSS: string, aiConfig: AIConfig): Promise<string> {
  const { data } = await postArticleModel<{ css: string }>("/api/generate-style", {
    prompt, baseCSS, ...(isLocalApiKeyConfigured(aiConfig) ? { aiConfig: aiRequestConfig(aiConfig) } : {}),
  }, aiConfig, 300000)
  const rawCss = typeof data.css === "string" ? data.css.trim() : ""
  const fencedCss = rawCss.match(/```(?:css)?\s*([\s\S]*?)```/i)?.[1]
  const styleCss = rawCss.match(/<style[^>]*>([\s\S]*?)<\/style>/i)?.[1]
  const cssStart = rawCss.search(/#wemd(?=\s|[{:.#>+~]|\[)/)
  const css = (fencedCss ?? styleCss ?? (cssStart >= 0 ? rawCss.slice(cssStart) : rawCss))
    .replace(/\s*```\s*$/i, "")
    .replace(/\s*<\/style>\s*$/i, "")
    .trim()
  if (!css.includes("#wemd") || !css.includes("{")) throw new Error("AI 未返回有效样式，请换一种描述重试")
  return css
}

export type EnhanceWechatLayoutMode = "editorial" | "deep-read" | "tutorial" | "story"

export interface EnhanceWechatLayoutResult {
  enhancedMarkdown: string
  summary: string[]
}

/** AI 智能版式编排：不改事实，只升级手机端段落节奏、重点高亮、提示卡与指标条 */
export async function enhanceWechatLayout(
  input: { content: string; title?: string; mode?: EnhanceWechatLayoutMode },
  aiConfig: AIConfig,
): Promise<EnhanceWechatLayoutResult> {
  const { data } = await postArticleModel<EnhanceWechatLayoutResult>(
    "/api/enhance-layout",
    {
      content: input.content,
      title: input.title,
      mode: input.mode ?? "editorial",
      ...(isLocalApiKeyConfigured(aiConfig) ? { aiConfig: aiRequestConfig(aiConfig) } : {}),
    },
    aiConfig,
    240000,
  )
  const enhancedMarkdown = typeof data?.enhancedMarkdown === "string" ? data.enhancedMarkdown.trim() : ""
  if (!enhancedMarkdown) throw new Error("AI 未返回有效排版内容，请重试")
  const summary = Array.isArray(data.summary)
    ? data.summary.map(item => String(item).trim()).filter(Boolean)
    : ["已完成手机端刊物版式优化"]
  return { enhancedMarkdown, summary }
}

export interface TitleLabCandidate {
  angle: string
  title: string
  curiosity: number
  value: number
  restraint: number
  clickbaitRisk: "low" | "medium" | "high"
  reason: string
}

/** AI 多角度标题实验室：生成 5 个差异化标题及三维评分 */
export async function generateTitleLabCandidates(
  input: { title: string; content: string },
  aiConfig: AIConfig,
): Promise<TitleLabCandidate[]> {
  const { data } = await postArticleModel<{ candidates: TitleLabCandidate[] }>(
    "/api/title-lab",
    {
      title: input.title,
      content: input.content,
      ...(isLocalApiKeyConfigured(aiConfig) ? { aiConfig: aiRequestConfig(aiConfig) } : {}),
    },
    aiConfig,
    180000,
  )
  return Array.isArray(data?.candidates) ? data.candidates : []
}

export async function readStyleTemplates(): Promise<Array<Record<string, unknown>>> {
  return (await axios.get<Array<Record<string, unknown>>>("/api/templates")).data
}

export async function writeStyleTemplate(payload: { id: string; name: string; desc: string; accentColor: string; css: string; isBuiltin: boolean }): Promise<void> {
  await axios.post("/api/templates", payload)
}

export async function removeStyleTemplate(id: string): Promise<void> {
  await axios.delete(`/api/templates/${encodeURIComponent(id)}`)
}

export type DeepSeekOperation = "chat" | "search" | "fetch" | "ocr" | "asr" | "tts"
interface DeepSeekSearchResponse {
  results: Array<{ title: string; url: string; snippet: string; summary: string; siteName?: string; datePublished?: string }>
}
export interface DeepSeekChatResponse {
  content: string
  annotations: Array<{ url_citation: { url: string; title: string } }>
}

export function formatDeepSeekResearch(content: string, annotations: DeepSeekChatResponse["annotations"]): string {
  const sources = new Map(annotations.map(({ url_citation }) => [url_citation.url, url_citation.title]))
  const links = [...sources].map(([url, title]) => `- ${title ? `${title} · ` : ""}${url}`)
  return links.length ? `${content}\n\n#### 引用来源\n${links.join("\n")}` : content
}

export function transcribeDeepSeekMaterial(file: File): Promise<{ text: string }> {
  const form = new FormData()
  form.append("file", file)
  form.append("confirmedCost", "true")
  return deepSeekRequest("asr", form)
}

export async function searchDeepSeekMaterials(query: string): Promise<MaterialSearchResult[]> {
  const { results } = await deepSeekRequest<DeepSeekSearchResponse>("search", { query, confirmedCost: true })
  return results.map(row => ({
    title: row.title || row.url, url: row.url, snippet: row.snippet || row.summary,
    source: row.siteName || new URL(row.url).hostname, datePublished: row.datePublished,
  }))
}

export async function fetchDeepSeekMaterial(url: string): Promise<{ title: string; content: string }> {
  return deepSeekRequest("fetch", { url, confirmedCost: true })
}

export async function parseDeepSeekMaterial(file: File, purpose: "text_recognition" | "rich_layout_recognition"): Promise<{ content: string }> {
  const form = new FormData()
  form.append("file", file)
  form.append("purpose", purpose)
  form.append("confirmedCost", "true")
  return deepSeekRequest("ocr", form)
}

export function deepSeekRequest(operation: "tts", body: Record<string, unknown>, signal?: AbortSignal): Promise<Blob>
export function deepSeekRequest<T extends object = Record<string, unknown>>(operation: DeepSeekOperation | "status", body?: Record<string, unknown> | FormData, signal?: AbortSignal, key?: string): Promise<T>
export async function deepSeekRequest(operation: DeepSeekOperation | "status", body?: Record<string, unknown> | FormData, signal?: AbortSignal, key?: string): Promise<Record<string, unknown> | Blob> {
  const token = localStorage.getItem("auth_token")
  const multipart = body instanceof FormData
  const response = await fetch(`/api/deepseek/${operation}`, {
    method: operation === "status" ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token || ""}`, ...deepSeekKeyHeaders(key), ...(multipart || !body ? {} : { "Content-Type": "application/json" }) },
    body: body ? multipart ? body : JSON.stringify(body) : undefined,
    signal,
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(error.error || `请求失败 (${response.status})`)
  }
  return operation === "tts" ? response.blob() : response.json()
}

// ── 增长飞轮：数据反哺写作资产 / 每日选题雷达 / 常青爆文翻新与合集 ─────────────────

export async function distillWechatWinningRules(applyToProfile = false): Promise<DistilledRulesResult> {
  const response = await axios.post<DistilledRulesResult>("/api/wechat-analytics/distill-rules", {
    applyToProfile,
  })
  return response.data
}

export async function fetchRadarSources(): Promise<{
  sources: RadarSource[]
  presets: Array<Omit<RadarSource, "id" | "addedAt" | "enabled">>
  suggestedKeywords?: string[]
  derivedFromAccount?: boolean
}> {
  const response = await axios.get("/api/radar/sources")
  return response.data as {
    sources: RadarSource[]
    presets: Array<Omit<RadarSource, "id" | "addedAt" | "enabled">>
    suggestedKeywords?: string[]
    derivedFromAccount?: boolean
  }
}

export async function addRadarSource(input: {
  kind: "keyword" | "rss" | "benchmark"
  name: string
  url?: string
  keywords?: string
}): Promise<RadarSource> {
  const response = await axios.post<RadarSource>("/api/radar/sources", input)
  return response.data
}

export async function deleteRadarSource(id: string): Promise<{ success: boolean; remaining: number }> {
  const response = await axios.delete(`/api/radar/sources/${encodeURIComponent(id)}`)
  return response.data as { success: boolean; remaining: number }
}

export async function fetchRadarHotTrends(options: {
  platform?: HotTrendPlatform | "all"
  refresh?: boolean
} = {}): Promise<{
  items: HotTrendItem[]
  updatedAt: string
  platformCounts: Record<HotTrendPlatform, number>
}> {
  const params = new URLSearchParams()
  if (options.platform && options.platform !== "all") params.set("platform", options.platform)
  if (options.refresh) params.set("refresh", "1")
  const qs = params.toString()
  const response = await axios.get(`/api/radar/hot${qs ? `?${qs}` : ""}`)
  return response.data as {
    items: HotTrendItem[]
    updatedAt: string
    platformCounts: Record<HotTrendPlatform, number>
  }
}

export async function searchRadarLive(
  query: string,
  aiConfig?: Record<string, unknown>,
): Promise<{
  query: string
  items: RadarFeedItem[]
  webSearchAvailable: boolean
  webSearchUsed: boolean
  searchedAt: string
}> {
  const response = await axios.post("/api/radar/search", { query, aiConfig }, { timeout: 20000 })
  return response.data as {
    query: string
    items: RadarFeedItem[]
    webSearchAvailable: boolean
    webSearchUsed: boolean
    searchedAt: string
  }
}

export async function readRadarSourceUrl(url: string): Promise<{
  fetched: boolean
  url: string
  title: string
  content: string
}> {
  const response = await axios.post("/api/radar/read-source", { url }, { timeout: 12000 })
  return response.data as {
    fetched: boolean
    url: string
    title: string
    content: string
  }
}

export interface RadarAutoConfig {
  enabled: boolean
  intervalMinutes: number
  autoAgentAnalyze: boolean
  lastAutoRunAt?: string | null
}

export interface RadarRagReference {
  title: string
  score: number
  snippet: string
}

export interface RadarFunnel {
  found: number
  screenedOut: number
  stale: number
  unreadable: number
  read: number
  skippedByAgent: number
  pitched: number
}

export async function updateRadarAutoConfig(patch: Partial<RadarAutoConfig>): Promise<RadarAutoConfig> {
  const response = await axios.put("/api/radar/auto-config", patch)
  return response.data as RadarAutoConfig
}

export async function fetchRadarPitches(): Promise<{
  pitches: RadarPitchCard[]
  scannedAt: string | null
  fetchedCount: number
  usedKeywords?: string[]
  agentAnalyzed?: boolean
  ragUsedCount?: number
  ragReferences?: RadarRagReference[]
  autoConfig?: RadarAutoConfig
  funnel?: RadarFunnel
  notice?: string
}> {
  const response = await axios.get("/api/radar/pitches")
  return response.data as {
    pitches: RadarPitchCard[]
    scannedAt: string | null
    fetchedCount: number
    usedKeywords?: string[]
    agentAnalyzed?: boolean
    ragUsedCount?: number
    ragReferences?: RadarRagReference[]
    autoConfig?: RadarAutoConfig
    funnel?: RadarFunnel
    notice?: string
  }
}

export async function scanRadarTopics(aiConfig?: Record<string, unknown>, useAgent = true): Promise<{
  added?: number
  pitches: RadarPitchCard[]
  scannedAt: string
  fetchedCount: number
  sourceCount: number
  webSearchCount?: number
  hotBoardCount?: number
  rssCount?: number
  usedKeywords?: string[]
  agentAnalyzed?: boolean
  ragUsedCount?: number
  ragReferences?: RadarRagReference[]
  funnel?: RadarFunnel
  notice?: string
}> {
  // 需要逐篇读原文再交给模型分析，耗时比只看搜索摘要长。
  const response = await axios.post(
    "/api/radar/scan",
    { aiConfig, useAgent },
    { timeout: 180000 },
  )
  return response.data as {
    pitches: RadarPitchCard[]
    scannedAt: string
    fetchedCount: number
    sourceCount: number
    webSearchCount?: number
    hotBoardCount?: number
    rssCount?: number
    usedKeywords?: string[]
    agentAnalyzed?: boolean
    ragUsedCount?: number
    ragReferences?: RadarRagReference[]
    funnel?: RadarFunnel
    notice?: string
  }
}

export async function fetchEvergreenCandidates(): Promise<{
  candidates: EvergreenCandidate[]
  totalArticles: number
}> {
  const response = await axios.get("/api/radar/evergreen")
  return response.data as {
    candidates: EvergreenCandidate[]
    totalArticles: number
  }
}

export async function buildSeriesOutlineDraft(
  articleIds: string[],
  seriesTitle?: string,
): Promise<{ title: string; task: string; materials: string; article: string }> {
  const response = await axios.post("/api/radar/series-outline", {
    articleIds,
    seriesTitle,
  })
  return response.data as { title: string; task: string; materials: string; article: string }
}

// ── 外部输入生态：MCP / Agent 状态与语音口述直出 ─────────────────────────────

export interface AgentMcpStatus {
  enabled: boolean
  user: { id: string; username: string; role: string }
  capabilities: {
    articles: string[]
    publishing: string[]
    editorial?: string[]
  }
  mcp?: {
    command: string
    entry: string
    env: string[]
  }
}

export async function fetchAgentStatus(): Promise<AgentMcpStatus> {
  const response = await axios.get<AgentMcpStatus>("/api/agent/status")
  return response.data
}

export interface VoiceToDraftResponse {
  result: string
  removedFillerCount: number
  highlights: string[]
  usedAI: boolean
}

export async function voiceTranscriptToDraft(
  articleId: string,
  input: {
    transcript: string
    mode: VoiceOutputMode
    title?: string
    aiConfig?: Record<string, unknown>
  },
): Promise<VoiceToDraftResponse> {
  const response = await axios.post<VoiceToDraftResponse>(
    `/api/articles/${encodeURIComponent(articleId)}/voice-to-draft`,
    input,
    { timeout: 60000 },
  )
  return response.data
}

// ── 编辑部排期日历 & 文章转音频导读 / 双人播客工坊 ─────────────────────────────

export async function fetchEditorialCalendar(): Promise<{
  articles: EditorialCalendarArticle[]
  schedules: EditorialScheduleItem[]
}> {
  const response = await axios.get("/api/calendar")
  return response.data as {
    articles: EditorialCalendarArticle[]
    schedules: EditorialScheduleItem[]
  }
}

export async function upsertEditorialSchedule(
  articleId: string,
  input: {
    scheduledDate: string
    status: EditorialScheduleStatus
    platforms: EditorialSchedulePlatform[]
    note?: string
  },
): Promise<EditorialScheduleItem> {
  const response = await axios.put<EditorialScheduleItem>(
    `/api/calendar/${encodeURIComponent(articleId)}`,
    input,
  )
  return response.data
}

export async function deleteEditorialSchedule(articleId: string): Promise<{ success: boolean }> {
  const response = await axios.delete(`/api/calendar/${encodeURIComponent(articleId)}`)
  return response.data as { success: boolean }
}

export interface SyncEditorialPublishedResult {
  syncedCount: number
  workflowMatched: number
  analyticsMatched: number
  wechatDraftMatched: number
  wechatPublishedMatched: number
  warnings: string[]
  articles: EditorialCalendarArticle[]
  schedules: EditorialScheduleItem[]
}

export async function syncEditorialPublished(
  wechatHeaders?: Record<string, string>,
): Promise<SyncEditorialPublishedResult> {
  const response = await axios.post<SyncEditorialPublishedResult>(
    "/api/calendar/sync-published",
    {},
    { headers: wechatHeaders, timeout: 25000 },
  )
  return response.data
}

export interface SyncedRagConfigPayload {
  canEdit: boolean
  isolated?: boolean
  rag: PlatformRagConfig
  secrets: {
    embeddingApiKey: SecretStatus
    zhipuApiKey: SecretStatus
  }
  ragReady: boolean
  cloudReady: boolean
  updatedAt: string | null
}

export async function fetchRagConfig(): Promise<SyncedRagConfigPayload> {
  const response = await axios.get<SyncedRagConfigPayload>("/api/rag/config")
  return response.data
}

export async function saveRagConfig(input: {
  rag: Partial<PlatformRagConfig>
  embeddingApiKey?: string
  clearEmbeddingApiKey?: boolean
  zhipuKnowledgeApiKey?: string
  clearZhipuKnowledgeApiKey?: boolean
}): Promise<SyncedRagConfigPayload> {
  const response = await axios.put<SyncedRagConfigPayload>("/api/rag/config", input)
  return response.data
}

export async function testRagConnection(): Promise<{ ok: boolean; msg: string }> {
  const response = await axios.post<{ ok: boolean; msg: string }>("/api/rag/test", {}, { timeout: 25000 })
  return response.data
}

export async function generatePodcastScript(
  articleId: string,
  input: {
    title?: string
    content: string
    mode: PodcastMode
    aiConfig?: Record<string, unknown>
  },
): Promise<PodcastScriptResult> {
  const response = await axios.post<PodcastScriptResult>(
    `/api/articles/${encodeURIComponent(articleId)}/podcast-script`,
    input,
    { timeout: 60000 },
  )
  return response.data
}

// ── DeepSeek V4.1 多模态信息图工坊（渲染+视觉自检） & 手机排版视觉体检 ─────────

export type VisualCraftKind = "infographic" | "architecture" | "comparison" | "timeline" | "data_card"

export interface VisualCraftResult {
  id: string
  url: string
  alt: string
  kind: VisualCraftKind
  width: number
  height: number
  repaired: boolean
  rounds: number
  model: string
  critique: {
    passed: boolean
    score: number
    summary: string
    defects: string[]
    visionChecked: boolean
  }
}

export interface MultimodalVisualQAResult {
  overallScore: number
  dimensions: {
    typography: number
    visualRhythm: number
    mobileReadability: number
    coverImpact: number
  }
  verdict: string
  issues: Array<{
    area: string
    problem: string
    suggestion: string
    severity: "high" | "medium" | "low"
  }>
  highlights: string[]
  model: string
  visionEnabled: boolean
}

export async function previewClosingComic(articleId: string, input: { article: string; title: string; accentColor?: string },
  config: AIConfig, signal: AbortSignal): Promise<ClosingComicPreview> {
  const endpoints = [...browserArticleModel({ ...config }),
    ...browserCoverModel("gpt-image", { coverApiKey: comicOpenAiImageKey(config) }),
    ...browserCoverModel("stability", { coverApiKey: config.coverProvider === "stability" ? config.coverApiKey : "" })]
  return withBrowserModel(endpoints, signal, async headers => {
    const { data } = await axios.post<ClosingComicPreview>(`/api/articles/${encodeURIComponent(articleId)}/closing-comic`,
      { ...input, aiConfig: aiRequestConfig(config) }, { headers: { ...deepSeekKeyHeaders(), ...headers }, signal, timeout: 420000 })
    return data
  })
}

export async function craftArticleVisual(
  articleId: string,
  input: {
    title?: string
    brief: string
    articleExcerpt?: string
    kind: VisualCraftKind
    accentColor?: string
    aiConfig?: Record<string, unknown>
  },
): Promise<VisualCraftResult> {
  const response = await axios.post<VisualCraftResult>(
    `/api/articles/${encodeURIComponent(articleId)}/visual-craft`,
    input,
    { timeout: 180000 },
  )
  return response.data
}

export async function runArticleVisualQA(
  articleId: string,
  input: {
    title?: string
    html: string
    coverDataUrl?: string
    aiConfig?: Record<string, unknown>
  },
): Promise<MultimodalVisualQAResult> {
  const response = await axios.post<MultimodalVisualQAResult>(
    `/api/articles/${encodeURIComponent(articleId)}/visual-qa`,
    input,
    { timeout: 120000 },
  )
  return response.data
}

export interface UserAssetExportBundle {
  schemaVersion: 1
  exportedAt: string
  articles: Array<{
    dirName: string
    title: string
    task: string
    article: string
    xiaohongshu: string
  }>
  customTemplates: Array<{
    id: string
    name: string
    description: string
    accentColor: string
    css: string
  }>
  writingProfile: Record<string, unknown>
  globalMemory: string
  radarSources: unknown[]
}

export interface UserAssetImportSummary {
  success: boolean
  articlesImported: number
  articlesSkipped: number
  templatesImported: number
  templatesSkipped: number
  writingProfileUpdated: boolean
  globalMemoryUpdated: boolean
  radarSourcesUpdated: boolean
}

export async function exportUserAssetsBundle(): Promise<UserAssetExportBundle> {
  const response = await axios.get<UserAssetExportBundle>("/api/settings/export-assets", { timeout: 60000 })
  return response.data
}

export async function importUserAssetsBundle(
  bundle: unknown,
  overwriteExisting = false,
): Promise<UserAssetImportSummary> {
  const response = await axios.post<UserAssetImportSummary>(
    "/api/settings/import-assets",
    { bundle, overwriteExisting },
    { timeout: 60000 },
  )
  return response.data
}

export interface WechatHistorySyncResult {
  success: boolean
  fetchedPublished: number
  fetchedDrafts: number
  imported: number
  skipped: number
  importedTitles: string[]
  skippedTitles: string[]
  warnings: string[]
}

export interface HistoryArticlesImportResult {
  success: boolean
  imported: number
  skipped: number
  importedTitles: string[]
  skippedTitles: string[]
}

export async function syncWechatHistoryArticles(
  wechatHeaders: Record<string, string>,
  options: { includePublished?: boolean; includeDrafts?: boolean; limit?: number } = {},
): Promise<WechatHistorySyncResult> {
  const response = await axios.post<WechatHistorySyncResult>(
    "/api/wechat/sync-history",
    {
      includePublished: options.includePublished ?? true,
      includeDrafts: options.includeDrafts ?? true,
      limit: options.limit ?? 20,
    },
    { headers: wechatHeaders, timeout: 60000 },
  )
  return response.data
}

export async function importHistoryArticles(
  articles: Array<{ title: string; content: string; digest?: string }>,
): Promise<HistoryArticlesImportResult> {
  const response = await axios.post<HistoryArticlesImportResult>(
    "/api/articles/import-history",
    { articles },
    { timeout: 60000 },
  )
  return response.data
}

export interface EmailAuthStatus {
  enabled: boolean
  requireOnRegister: boolean
}

export interface MaskedSmtpConfig {
  enabled: boolean
  requireOnRegister: boolean
  host: string
  port: number
  user: string
  fromName: string
  passConfigured: boolean
  passMasked: string
  ready: boolean
  source: "admin" | "env" | "none"
  updatedAt?: string
}

export async function fetchEmailAuthStatus(): Promise<EmailAuthStatus> {
  const response = await axios.get<EmailAuthStatus>("/api/auth/email-status")
  return response.data
}

export async function sendAuthEmailCode(
  email: string,
  purpose: "register" | "reset_password",
): Promise<{ success: boolean; cooldownSeconds: number }> {
  const response = await axios.post<{ success: boolean; cooldownSeconds: number }>("/api/auth/send-code", {
    email: email.trim(),
    purpose,
  })
  return response.data
}

export async function resetPasswordWithEmailCode(
  email: string,
  verificationCode: string,
  newPassword: string,
): Promise<{ success: boolean; username: string }> {
  const response = await axios.post<{ success: boolean; username: string }>("/api/auth/reset-password", {
    email: email.trim(),
    verificationCode: verificationCode.trim(),
    newPassword,
  })
  return response.data
}

export async function sendBindEmailCode(email: string): Promise<{ success: boolean; cooldownSeconds: number }> {
  const response = await axios.post<{ success: boolean; cooldownSeconds: number }>("/api/auth/bind-email/send-code", {
    email: email.trim(),
  })
  return response.data
}

export async function bindAccountEmail(
  email: string,
  verificationCode?: string,
): Promise<{ success: boolean; email: string }> {
  const payload: Record<string, string> = { email: email.trim() }
  if (verificationCode && verificationCode.trim()) payload.verificationCode = verificationCode.trim()
  const response = await axios.post<{ success: boolean; email: string }>("/api/auth/bind-email", payload)
  return response.data
}

export async function fetchAdminSmtpConfig(): Promise<MaskedSmtpConfig> {
  const response = await axios.get<{ config: MaskedSmtpConfig }>("/api/admin/smtp-config")
  return response.data.config
}

export async function saveAdminSmtpConfig(input: {
  enabled?: boolean
  requireOnRegister?: boolean
  host?: string
  port?: number
  user?: string
  fromName?: string
  pass?: string
  clearPass?: boolean
}): Promise<MaskedSmtpConfig> {
  const response = await axios.put<{ success: boolean; config: MaskedSmtpConfig }>("/api/admin/smtp-config", input)
  return response.data.config
}

export async function testAdminSmtpConfig(to: string): Promise<{ ok: boolean; msg: string }> {
  const response = await axios.post<{ ok: boolean; msg: string }>("/api/admin/smtp-config/test", { to: to.trim() })
  return response.data
}

export type { TitleSuggestionItem, TitleSuggestionResult }

export async function suggestTitlesFromArticles(
  input: {
    count?: number
    direction?: string
    focusArticleId?: string
    currentTitle?: string
    articleContent?: string
    excludeTitles?: string[]
  },
  aiConfig: AIConfig,
): Promise<TitleSuggestionResult> {
  const response = await postArticleModel<TitleSuggestionResult>(
    "/api/articles/suggest-titles",
    {
      ...input,
      aiConfig: aiRequestConfig(aiConfig),
    },
    aiConfig,
    60000,
  )
  return response.data
}


export async function fetchRadarLibrary(view: RadarView, page: number) {
  return (await axios.get<RadarPage>("/api/radar/library", { params: { view, page } })).data
}

export async function updateRadarLibrary(view: RadarView, ids: string[], action: RadarAction) {
  await axios.post("/api/radar/library/action", { view, ids, action })
}

export async function researchRadarEntry(id: string, aiConfig: Record<string, unknown>) {
  return (await axios.post<RadarStudy>("/api/radar/library/research", { id, aiConfig }, { timeout: 90000 })).data
}
