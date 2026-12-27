import { discoverStories } from './radarDiscovery.ts'
import type { RadarStudy } from '../shared/radarLibrary.ts'
import { linkKey, radarHistory, radarQueries, selectRadarClues } from "./radarSelection.ts"
import { collectRadar, knownRadarAnchors, seedRadar } from "./radarLibrary.ts"
import { buildAccountProfile } from "./radarProfile.ts"
import { listUserArticleDigests } from "./articleStorage.ts"
import { getAllSettings, getSetting, setSetting } from "./db.ts"
import { logger } from "./logger.ts"
import { fetchPublicUrl } from "./utils/networkPolicy.ts"
import { normalizeCreatorWritingProfile } from "../shared/contentProduction.ts"
import {
  inferAccountTopicKeywords,
  isLegacyFakeRadarPitch,
  parseFeedXml,
  type HotTrendItem,
  type RadarFeedItem,
  type RadarPitchCard,
  type RadarSource,
} from "../shared/growthEngine.ts"
import {
  buildRadarAgentPrompt,
  buildReadCluePitch,
  extractPublishedDate,
  isSearchPageUrl,
  parseClueDate,
  parseRadarAgentReply,
  rankPitchesByFit,
  type AccountTopArticle,
  type ReadRadarClue,
} from "../shared/radarClues.ts"
import { resolveEffectiveAIConfig } from "./aiPlatformConfig.ts"
import { hasArticleApiKey } from "./utils/providerKeys.ts"
import { createArticleModel } from "./utils/index.ts"
import { createWritingWebResearch, publicSourceUrl } from "./writingResearch.ts"
import { fetchLiveHotTrends } from "./radarHotFeeds.ts"
import { matchRadarFocus, radarFocusKeywords } from "../shared/radarFocus.ts"
import { getWechatAnalyticsSnapshots } from "./wechatAnalyticsStore.ts"
import { rankWechatArticles } from "../shared/wechatAnalytics.ts"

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
  /** 搜到且命中关注词的线索 */
  found: number
  /** 聚合页、问答页、首页等 */
  screenedOut: number
  /** 超过时效的旧闻 */
  stale: number
  /** 读不到正文或正文不像报道 */
  unreadable: number
  /** 读到原文的报道 */
  read: number
  /** AI 判断不值得写或事实校验不过 */
  skippedByAgent: number
  /** 最终给出的卡片 */
  pitched: number
}

export const RADAR_PIPELINE_VERSION = 2

export interface RadarScanResultPayload {
  added?: number
  pitches: RadarPitchCard[]
  scannedAt: string
  fetchedCount: number
  sourceCount: number
  webSearchCount: number
  hotBoardCount: number
  rssCount: number
  usedKeywords: string[]
  agentAnalyzed: boolean
  ragUsedCount: number
  ragReferences: RadarRagReference[]
  funnel: RadarFunnel
  pipelineVersion?: number
  notice?: string
}

const DEFAULT_RADAR_AUTO_CONFIG: RadarAutoConfig = {
  enabled: true,
  intervalMinutes: 60,
  autoAgentAnalyze: true,
  lastAutoRunAt: null,
}

const ALLOWED_INTERVAL_MINUTES = new Set([15, 30, 60, 180, 360])

export const sourcesKey = (userId: string) => `topic_radar_sources:${userId}`
export const pitchesKey = (userId: string) => `topic_radar_pitches:${userId}`
export const autoConfigKey = (userId: string) => `topic_radar_auto:${userId}`

const scanningUsers = new Set<string>()

export function loadSources(userId: string): RadarSource[] {
  const raw = getSetting(sourcesKey(userId))
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is RadarSource => Boolean(item && typeof item === "object" && "id" in item && "name" in item))
}

export function saveSources(userId: string, list: RadarSource[]): void {
  setSetting(sourcesKey(userId), list.slice(0, 20))
}

export function getRadarAutoConfig(userId: string): RadarAutoConfig {
  const raw = getSetting(autoConfigKey(userId))
  if (!raw || typeof raw !== "object") return { ...DEFAULT_RADAR_AUTO_CONFIG }
  const obj = raw as Partial<RadarAutoConfig>
  const interval = Number(obj.intervalMinutes)
  return {
    enabled: obj.enabled !== false,
    intervalMinutes: ALLOWED_INTERVAL_MINUTES.has(interval) ? interval : DEFAULT_RADAR_AUTO_CONFIG.intervalMinutes,
    autoAgentAnalyze: obj.autoAgentAnalyze !== false,
    lastAutoRunAt: typeof obj.lastAutoRunAt === "string" ? obj.lastAutoRunAt : null,
  }
}

export function saveRadarAutoConfig(userId: string, patch: Partial<RadarAutoConfig>): RadarAutoConfig {
  const current = getRadarAutoConfig(userId)
  const interval = patch.intervalMinutes !== undefined ? Number(patch.intervalMinutes) : current.intervalMinutes
  const next: RadarAutoConfig = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    intervalMinutes: ALLOWED_INTERVAL_MINUTES.has(interval) ? interval : current.intervalMinutes,
    autoAgentAnalyze: typeof patch.autoAgentAnalyze === "boolean" ? patch.autoAgentAnalyze : current.autoAgentAnalyze,
    lastAutoRunAt: patch.lastAutoRunAt !== undefined ? patch.lastAutoRunAt : current.lastAutoRunAt,
  }
  setSetting(autoConfigKey(userId), next)
  return next
}

export function loadSavedPitches(userId: string): {
  pitches: RadarPitchCard[]
  scannedAt: string | null
  fetchedCount: number
  usedKeywords: string[]
  agentAnalyzed: boolean
  ragUsedCount: number
  ragReferences: RadarRagReference[]
  funnel?: RadarFunnel
  notice?: string
} {
  const raw = getSetting(pitchesKey(userId))
  if (!raw || typeof raw !== "object") {
    return {
      pitches: [],
      scannedAt: null,
      fetchedCount: 0,
      usedKeywords: [],
      agentAnalyzed: false,
      ragUsedCount: 0,
      ragReferences: [],
    }
  }
  // 旧版只看搜索摘要、没读原文，结果只失效展示，不删除持久数据。
  if ((raw as Record<string, unknown>).pipelineVersion !== RADAR_PIPELINE_VERSION) {
    return {
      pitches: [],
      scannedAt: null,
      fetchedCount: 0,
      usedKeywords: [],
      agentAnalyzed: false,
      ragUsedCount: 0,
      ragReferences: [],
      notice: "选题逻辑已升级为先读原文再出选题，旧结果不再展示，请重新抓取。",
    }
  }
  const obj = raw as Record<string, unknown>
  const rawPitches = Array.isArray(obj.pitches) ? (obj.pitches as RadarPitchCard[]) : []
  // 旧 RAG 联动结果只失效展示，不删除持久数据。
  const hasLegacyRag = Number(obj.ragUsedCount) > 0
    || (Array.isArray(obj.ragReferences) && obj.ragReferences.length > 0)
    || rawPitches.some(item => item && typeof item === "object" && "ragConnection" in item)
  if (hasLegacyRag) {
    return {
      pitches: [],
      scannedAt: null,
      fetchedCount: 0,
      usedKeywords: [],
      agentAnalyzed: false,
      ragUsedCount: 0,
      ragReferences: [],
      notice: "旧版知识库联动选题已失效，请重新扫描外部真实线索。",
    }
  }
  const cleaned = rawPitches.filter(item => item && !isLegacyFakeRadarPitch(item))
  // 调查允许整轮空选。保留时间才能让页面遵守自动扫描间隔。
  const completed = cleaned.length > 0 || obj.discovery === true
  return {
    pitches: cleaned,
    scannedAt: completed && typeof obj.scannedAt === "string" ? obj.scannedAt : null,
    fetchedCount: completed && typeof obj.fetchedCount === "number" ? obj.fetchedCount : 0,
    usedKeywords: Array.isArray(obj.usedKeywords)
      ? obj.usedKeywords.filter((k): k is string => typeof k === "string" && k.trim().length > 0)
      : [],
    agentAnalyzed: Boolean(obj.agentAnalyzed),
    ragUsedCount: 0,
    ragReferences: [],
    funnel: obj.funnel && typeof obj.funnel === "object" ? obj.funnel as RadarFunnel : undefined,
    notice: typeof obj.notice === "string" ? obj.notice : undefined,
  }
}

export function extractKeywordsFromSources(sources: RadarSource[]): string[] {
  return radarFocusKeywords(sources)
}

export function scoreHotTrendMatch(item: HotTrendItem, keywords: string[]): string | null {
  return matchRadarFocus(`${item.title} ${item.summary} ${item.tag || ""}`, keywords)
}

export function hotTrendToFeedItem(item: HotTrendItem, matchedKeyword?: string): RadarFeedItem {
  const parts = [
    item.summary,
    item.hotValue ? `当前热度 ${item.hotValue}` : "",
    item.publishedAt ? `发布于 ${item.publishedAt}` : "",
  ].filter(Boolean)
  return {
    sourceName: item.platformLabel,
    title: item.title,
    link: item.url,
    summary: parts.join(" · "),
    publishedAt: item.publishedAt || new Date().toISOString(),
    origin: "hot_board",
    matchedKeyword,
  }
}

async function fetchRssSource(source: RadarSource): Promise<RadarFeedItem[]> {
  if (!source.url) return []
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetchPublicUrl(source.url, {
      headers: {
        "User-Agent": "DashyTopicRadar/1.0 (+https://0oq8he.site)",
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1",
      },
      signal: controller.signal,
    })
    if (!response.ok) return []
    const text = (await response.text()).slice(0, 800_000)
    return parseFeedXml(text, source.name, 6).map(item => ({
      ...item,
      sourceId: source.id,
      origin: "rss" as const,
      matchedKeyword: source.name,
    }))
  } catch (error: unknown) {
    logger.warn("TOPIC_RADAR", "抓取订阅源失败，已跳过", {
      sourceName: source.name,
      error: error instanceof Error ? error.message : String(error),
    })
    return []
  } finally {
    clearTimeout(timeout)
  }
}

const MAX_CARDS = 10
const READ_TIMEOUT_MS = 12_000
const MODEL_TIMEOUT_MS = 40_000

/** 公众号后台阅读最高的文章，用来判断什么线索适合这个号。读取失败时返回空。 */
export function loadAccountPerformance(userId: string): { topArticles: AccountTopArticle[]; medianReads: number } {
  try {
    const latest = getWechatAnalyticsSnapshots(userId)[0]
    if (!latest) return { topArticles: [], medianReads: 0 }
    const ranked = rankWechatArticles(latest).filter(article => article.reads > 0)
    const reads = ranked.map(article => article.reads).sort((a, b) => a - b)
    const mid = Math.floor(reads.length / 2)
    const medianReads = !reads.length ? 0 : reads.length % 2 ? reads[mid] : Math.round((reads[mid - 1] + reads[mid]) / 2)
    return { topArticles: ranked.slice(0, 6).map(article => ({ title: article.title, reads: article.reads })), medianReads }
  } catch (error: unknown) {
    logger.warn("TOPIC_RADAR", "读取公众号表现数据失败，选题不参考阅读数据", {
      userId, error: error instanceof Error ? error.message : String(error),
    })
    return { topArticles: [], medianReads: 0 }
  }
}

function emptyFunnel(): RadarFunnel {
  return { found: 0, screenedOut: 0, stale: 0, unreadable: 0, read: 0, skippedByAgent: 0, pitched: 0 }
}

export async function runRadarScanForUser(params: {
  userId: string
  role: string
  aiConfig?: Record<string, unknown>
  useAgent?: boolean
}): Promise<RadarScanResultPayload> {
  const { userId, role, aiConfig } = params
  if (scanningUsers.has(userId)) {
    const cached = loadSavedPitches(userId)
    return {
      ...cached,
      added: 0,
      notice: "当前账号正在检索，完成后可重新查看选题库。",
      scannedAt: cached.scannedAt || new Date().toISOString(),
      sourceCount: loadSources(userId).length,
      webSearchCount: 0,
      hotBoardCount: 0,
      rssCount: 0,
      funnel: cached.funnel || emptyFunnel(),
    }
  }
  scanningUsers.add(userId)
  try {
    const nowMs = Date.now()
    const sources = loadSources(userId).filter(s => s.enabled)
    const profile = normalizeCreatorWritingProfile(getSetting(`creator_writing_profile:${userId}`))
    const articles = listUserArticleDigests(userId)
    const account = loadAccountPerformance(userId)
    const existingTitles = [...new Set([...account.topArticles, ...articles].map(a => a.title.trim()).filter(Boolean))]
    const { recent, round } = radarHistory(getSetting(pitchesKey(userId)))
    const cfg = resolveEffectiveAIConfig({ role, userId, requestConfig: aiConfig })
    const { interests, coverage } = await buildAccountProfile(userId, articles, {
      leaders: account.topArticles, medianReads: account.medianReads, audience: profile.audience,
    }, params.useAgent !== false && hasArticleApiKey(cfg) ? async prompt => {
      const { complete } = createArticleModel(cfg)
      const reply = await complete({ messages: [{ role: "user", content: prompt }], temperature: 0.2, stream: false }, 1, 18000)
      return String(reply.data.choices?.[0]?.message?.content || "")
    } : undefined)
    seedRadar(userId, () => loadSavedPitches(userId).pitches)
    const userKeywords = extractKeywordsFromSources(sources)
    const defaults = [...new Set([...interests.slice(0, 2), ...inferAccountTopicKeywords(profile, [], 3), ...interests])]
    const activeKeywords = userKeywords.length ? userKeywords.slice(0, 20)
      : sources.length ? [] : defaults.slice(0, 3)
    const queries = radarQueries(activeKeywords, interests, round, new Date(nowMs))

    const research = createWritingWebResearch(cfg)
    const searchFn = research.search

    const exploratory = new Set<string>()
    const searchJob = async (): Promise<RadarFeedItem[]> => {
      if (!searchFn || activeKeywords.length === 0) return []
      const fetchKeyword = async (keyword: string): Promise<RadarFeedItem[]> => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 8_500)
        try {
          const rows = await searchFn(keyword, controller.signal)
          return rows.flatMap<RadarFeedItem>(row => {
            const safeUrl = publicSourceUrl(row.url)
            const title = (row.title || "").replace(/\s+/g, " ").trim()
            if (!title || !safeUrl) return []
            if (queries.length > activeKeywords.length && keyword === queries[queries.length - 1]) exploratory.add(linkKey(safeUrl))
            let hostName = (row.source || "").trim()
            if (!hostName) {
              try { hostName = new URL(safeUrl).hostname } catch { hostName = "全网检索" }
            }
            return [{
              sourceName: hostName,
              title: title.slice(0, 120),
              link: safeUrl,
              summary: (row.snippet || "").replace(/\s+/g, " ").trim().slice(0, 260),
              publishedAt: row.datePublished || "",
              origin: "web_search",
              matchedKeyword: keyword,
            }]
          })
        } finally {
          clearTimeout(timer)
        }
      }
      const rows: RadarFeedItem[] = []
      // 覆盖所有关注词，但最多六个搜索并发，避免瞬时打满搜索配额。
      for (let offset = 0; offset < queries.length; offset += 6) {
        const settled = await Promise.allSettled(queries.slice(offset, offset + 6).map(fetchKeyword))
        rows.push(...settled.flatMap(entry => entry.status === "fulfilled" ? entry.value : []))
      }
      return rows
    }

    const rssSources = sources.filter(s => s.kind === "rss" && s.url).slice(0, 8)
    const [webSearchItems, rssNested, hotRes] = await Promise.all([
      searchJob(),
      Promise.all(rssSources.map(src => fetchRssSource(src))),
      fetchLiveHotTrends().catch(() => ({
        items: [] as HotTrendItem[],
        updatedAt: new Date().toISOString(),
        platformCounts: { baidu: 0, toutiao: 0, bilibili: 0, thepaper: 0 },
      })),
    ])
    const rssItems = rssNested.flat()
    const matchedHotItems = hotRes.items.flatMap(h => {
      const hit = scoreHotTrendMatch(h, activeKeywords)
      return hit ? [hotTrendToFeedItem(h, hit)] : []
    })
    // 检索词标签不等于内容相关，搜索结果仍需按标题和摘要匹配。
    const relevantSearchItems = activeKeywords.length > 0
      ? webSearchItems.flatMap(item => {
        const matchedKeyword = matchRadarFocus(`${item.title} ${item.summary}`, activeKeywords)
        return matchedKeyword ? [{ ...item, matchedKeyword }] : []
      })
      : webSearchItems

    const funnel = emptyFunnel()
    const { found, repeated } = selectRadarClues(
      [...relevantSearchItems, ...matchedHotItems, ...rssItems], existingTitles, recent, interests, nowMs, MAX_CARDS, exploratory,
    )
    funnel.found = found.length

    const clues: ReadRadarClue[] = await Promise.all(found.map(async (item): Promise<ReadRadarClue> => {
      const fallback: ReadRadarClue = { ...item, body: item.summary || "", bodyRead: false }
      if (!item.link || isSearchPageUrl(item.link)) return fallback
      try {
        const body = (await research.read(item.link, AbortSignal.timeout(READ_TIMEOUT_MS))).trim()
        if ((body.match(/[\u4e00-\u9fa5]/g) || []).length < 80) return fallback
        const knownDate = item.origin !== "hot_board" && parseClueDate(item.publishedAt) !== null ? item.publishedAt : ""
        return { ...item, publishedAt: knownDate || extractPublishedDate(body, nowMs) || item.publishedAt || "", body: body.slice(0, 8000), bodyRead: true }
      } catch {
        return fallback
      }
    }))
    funnel.read = clues.filter(clue => clue.bodyRead).length
    funnel.unreadable = clues.length - funnel.read

    let pitches: RadarPitchCard[] = clues.map((clue, index) => buildReadCluePitch(clue, index))
    let agentAnalyzed = false
    let notice: string | undefined

    let studies = new Map<string, RadarStudy>()
    const discovery = Boolean(searchFn && params.useAgent !== false && hasArticleApiKey(cfg))
    const shouldRunAgent = params.useAgent !== false && clues.length > 0 && hasArticleApiKey(cfg)
    if (shouldRunAgent) {
      try {
        const { complete } = createArticleModel(cfg)
        const known = [...existingTitles, ...recent.flat().map(ref => ref.title)]
        const context = JSON.stringify({ reader: profile.audience, account: profile.persona.accountInfo,
          interests, coverage, published: existingTitles.slice(0, 50), popular: account.topArticles.slice(0, 8) })
        if (discovery) {
          const result = await discoverStories(clues, research, async prompt => {
            const reply = await complete({ messages: [{ role: "user", content: prompt }], temperature: 0.25, stream: false }, 1, 30_000)
            return String(reply.data.choices?.[0]?.message?.content || "")
          }, context, [...known, ...knownRadarAnchors(userId)])
          pitches = result.pitches
          studies = result.studies
          agentAnalyzed = pitches.length > 0
          funnel.skippedByAgent = clues.length - pitches.length
          if (!pitches.length) notice = "这轮没有找到两篇正文能相互印证、又有新信息的选题。"
        } else {
          // 仅订阅且未开联网搜索时，保留单篇分析。
          const reply = await complete({
            messages: [{ role: "user", content: buildRadarAgentPrompt({
              clues, audience: profile.audience, persona: profile.persona.accountInfo, keywords: activeKeywords,
              existingTitles, interests, coverage, topArticles: account.topArticles, medianReads: account.medianReads,
            }) }], temperature: 0.4, stream: false,
          }, 1, MODEL_TIMEOUT_MS)
          const parsed = parseRadarAgentReply({ rawText: String(reply.data.choices?.[0]?.message?.content || ""),
            clues, historyTitles: new Set(existingTitles), existingTitles: new Set(known), limit: clues.length })
          pitches = rankPitchesByFit(clues.map((_, index) => parsed.byIndex.get(index) || pitches[index]))
          agentAnalyzed = parsed.byIndex.size > 0
          funnel.skippedByAgent = clues.length - parsed.byIndex.size
        }
      } catch {
        logger.warn("TOPIC_RADAR", "选题分析失败", { userId })
        if (discovery) pitches = []
        notice = discovery ? "本轮追查失败，已保留已有发现。" : "AI 分析没有成功，下面是原始线索。"
      }
    } else if (clues.length > 0 && params.useAgent !== false) {
      notice = "未配置文章模型，下面是原始线索，还没有提炼成选题。"
    }

    if (clues.length === 0) {
      notice = activeKeywords.length || rssSources.length
        ? `没有搜到和「${activeKeywords.join("、") || "订阅源"}」相关的内容。${searchFn ? "可以换个关注词再试。" : "请在 AI 平台配置中开启联网搜索，或添加 RSS 订阅。"}`
        : "先添加 2-3 个关注词，再抓取。"
    }
    if (repeated && !discovery) {
      notice = ["本轮没有发现新线索，已保留原有选题。", notice].filter(Boolean).join(" ")
    }
    funnel.pitched = pitches.filter(pitch => pitch.agentAnalyzed).length

    const added = collectRadar(userId, pitches, studies)
    if (pitches.length && !added && !repeated) notice = ["本轮报道都已收录，保留原有选题。", notice].filter(Boolean).join(" ")
    const now = new Date().toISOString()
    const payload: RadarScanResultPayload = {
      pitches,
      added,
      scannedAt: now,
      fetchedCount: funnel.found,
      sourceCount: sources.length,
      webSearchCount: webSearchItems.length,
      hotBoardCount: matchedHotItems.length,
      rssCount: rssItems.length,
      usedKeywords: activeKeywords,
      agentAnalyzed,
      ragUsedCount: 0,
      ragReferences: [],
      funnel,
      pipelineVersion: RADAR_PIPELINE_VERSION,
      ...(notice ? { notice } : {}),
    }
    const refs = discovery ? clues.map(c => ({ sourceTitle: c.title, sourceUrl: c.link,
      title: pitches.find(p => p.sourceUrl === c.link)?.title || c.title })) : pitches.map(({ sourceTitle, sourceUrl, title }) => ({ sourceTitle, sourceUrl, title }))
    setSetting(pitchesKey(userId), {
      ...payload, discovery, round: round + 1, recentBatches: refs.length ? [refs, ...recent.slice(0, 2)] : recent,
    })
    saveRadarAutoConfig(userId, { lastAutoRunAt: now })
    return payload
  } finally {
    scanningUsers.delete(userId)
  }
}

export function listRadarAutoDueUserIds(nowMs = Date.now()): string[] {
  const all = getAllSettings()
  const userIds = new Set<string>()
  for (const key of Object.keys(all)) {
    if (key.startsWith("topic_radar_sources:")) {
      userIds.add(key.slice("topic_radar_sources:".length))
    } else if (key.startsWith("topic_radar_auto:")) {
      userIds.add(key.slice("topic_radar_auto:".length))
    }
  }
  const due: string[] = []
  for (const userId of userIds) {
    if (!userId) continue
    const cfg = getRadarAutoConfig(userId)
    if (!cfg.enabled) continue
    const lastMs = cfg.lastAutoRunAt ? Date.parse(cfg.lastAutoRunAt) : 0
    const intervalMs = cfg.intervalMinutes * 60 * 1000
    if (!Number.isFinite(lastMs) || nowMs - lastMs >= intervalMs) {
      due.push(userId)
    }
  }
  return due
}
