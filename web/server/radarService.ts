import { listUserArticleDigests } from "./articleStorage.ts"
import { getAllSettings, getSetting, setSetting } from "./db.ts"
import { logger } from "./logger.ts"
import { fetchPublicUrl } from "./utils/networkPolicy.ts"
import { normalizeCreatorWritingProfile } from "../shared/contentProduction.ts"
import {
  buildDeterministicRadarPitches,
  inferAccountTopicKeywords,
  isLegacyFakeRadarPitch,
  parseFeedXml,
  type HotTrendItem,
  type RadarFeedItem,
  type RadarPitchCard,
  type RadarSource,
} from "../shared/growthEngine.ts"
import { resolveEffectiveAIConfig } from "./aiPlatformConfig.ts"
import { hasArticleApiKey } from "./utils/providerKeys.ts"
import { createArticleModel } from "./utils/index.ts"
import { createWritingWebResearch, publicSourceUrl } from "./writingResearch.ts"
import { fetchLiveHotTrends } from "./radarHotFeeds.ts"
import { retrieveRelevant } from "./rag.ts"
import { matchRadarFocus, radarFocusKeywords } from "../shared/radarFocus.ts"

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

export interface RadarScanResultPayload {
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
  const obj = raw as Record<string, unknown>
  const rawPitches = Array.isArray(obj.pitches) ? (obj.pitches as RadarPitchCard[]) : []
  const cleaned = rawPitches.filter(item => item && !isLegacyFakeRadarPitch(item))
  return {
    pitches: cleaned,
    scannedAt: cleaned.length > 0 && typeof obj.scannedAt === "string" ? obj.scannedAt : null,
    fetchedCount: cleaned.length > 0 && typeof obj.fetchedCount === "number" ? obj.fetchedCount : 0,
    usedKeywords: Array.isArray(obj.usedKeywords)
      ? obj.usedKeywords.filter((k): k is string => typeof k === "string" && k.trim().length > 0)
      : [],
    agentAnalyzed: Boolean(obj.agentAnalyzed),
    ragUsedCount: typeof obj.ragUsedCount === "number" ? obj.ragUsedCount : 0,
    ragReferences: Array.isArray(obj.ragReferences) ? (obj.ragReferences as RadarRagReference[]) : [],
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
      scannedAt: cached.scannedAt || new Date().toISOString(),
      sourceCount: loadSources(userId).length,
      webSearchCount: 0,
      hotBoardCount: 0,
      rssCount: 0,
    }
  }
  scanningUsers.add(userId)
  try {
    const sources = loadSources(userId).filter(s => s.enabled)
    const profile = normalizeCreatorWritingProfile(getSetting(`creator_writing_profile:${userId}`))
    const existingArticles = listUserArticleDigests(userId)
    const existingTitles = existingArticles.slice(0, 30).map(a => a.title)

    const userKeywords = extractKeywordsFromSources(sources)
    const inferredKeywords = userKeywords.length > 0
      ? []
      : inferAccountTopicKeywords(profile, existingArticles, 3)
    const activeKeywords = (userKeywords.length > 0 ? userKeywords : inferredKeywords).slice(0, 20)

    const cfg = resolveEffectiveAIConfig({ role, userId, requestConfig: aiConfig })
    const research = createWritingWebResearch(cfg)

    const searchFn = research.search
    const searchJob = async (): Promise<RadarFeedItem[]> => {
      if (!searchFn || activeKeywords.length === 0) return []
      const fetchKeyword = async (keyword: string): Promise<RadarFeedItem[]> => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 8_500)
        try {
          const rows = await searchFn(`${keyword} 最新 热点`, controller.signal)
          return rows.flatMap<RadarFeedItem>(row => {
            const safeUrl = publicSourceUrl(row.url)
            const title = (row.title || "").replace(/\s+/g, " ").trim()
            if (!title || !safeUrl) return []
            let hostName = (row.source || "").trim()
            if (!hostName) {
              try {
                hostName = new URL(safeUrl).hostname
              } catch {
                hostName = "全网检索"
              }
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
      // 覆盖所有关注词，但最多六个搜索并发，避免新词挤掉旧词或瞬时打满搜索配额。
      for (let offset = 0; offset < activeKeywords.length; offset += 6) {
        const settled = await Promise.allSettled(activeKeywords.slice(offset, offset + 6).map(fetchKeyword))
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

    const matchedHotItems: RadarFeedItem[] = []
    const fallbackHotItems: RadarFeedItem[] = []
    for (const h of hotRes.items) {
      const hit = scoreHotTrendMatch(h, activeKeywords)
      if (hit) {
        matchedHotItems.push(hotTrendToFeedItem(h, hit))
      } else if (fallbackHotItems.length < 8) {
        fallbackHotItems.push(hotTrendToFeedItem(h))
      }
    }

    // 检索词标签不等于内容真正相关，搜索结果仍需按标题和摘要匹配。
    const relevantSearchItems = activeKeywords.length > 0
      ? webSearchItems.flatMap(item => {
        const matchedKeyword = matchRadarFocus(`${item.title} ${item.summary}`, activeKeywords)
        return matchedKeyword ? [{ ...item, matchedKeyword }] : []
      })
      : webSearchItems
    const primaryClues = [...relevantSearchItems, ...matchedHotItems, ...rssItems]
    const hasFocus = activeKeywords.length > 0 || rssSources.length > 0
    const allRealClues = (hasFocus ? primaryClues : [...primaryClues, ...fallbackHotItems])
      .sort((left, right) => {
        const titleRelevance = (item: RadarFeedItem) => matchRadarFocus(item.title, activeKeywords)?.length || 0
        return titleRelevance(right) - titleRelevance(left)
          || (Date.parse(right.publishedAt) || 0) - (Date.parse(left.publishedAt) || 0)
      })

    // 2. RAG 检索知识库中与当前关注词 & 热点线索相关的历史文章和素材
    let ragReferences: RadarRagReference[] = []
    let ragBlock = ""
    const ragQuery = [
      ...activeKeywords,
      ...allRealClues.slice(0, 4).map(item => item.title),
    ].join(" ").slice(0, 320).trim()

    if (ragQuery) {
      try {
        const retrieved = await retrieveRelevant(ragQuery, {
          topK: 4,
          aiConfig: cfg,
          userId,
          scoreThreshold: 0.32,
        })
        ragReferences = retrieved.map(hit => ({
          title: hit.articleTitle || hit.articleId || "知识库片段",
          score: Math.round(hit.score * 100) / 100,
          snippet: hit.content.replace(/\s+/g, " ").trim().slice(0, 140),
        }))
        if (ragReferences.length > 0) {
          ragBlock = ragReferences
            .map((ref, idx) => `${idx + 1}. 《${ref.title}》（相关度 ${ref.score}）：${ref.snippet}`)
            .join("\n")
        }
      } catch (ragErr: unknown) {
        logger.warn("TOPIC_RADAR", "选题雷达 RAG 检索降级跳过", {
          userId,
          error: ragErr instanceof Error ? ragErr.message : String(ragErr),
        })
      }
    }

    let pitches = buildDeterministicRadarPitches({
      feedItems: allRealClues,
      sources,
      profile,
      existingTitles,
      limit: 5,
    })

    let notice: string | undefined
    if (allRealClues.length === 0) {
      notice = hasFocus
        ? `没有找到与${activeKeywords.length ? `「${activeKeywords.join("、")}」` : "订阅源"}相关的真实线索；不会用无关热榜补位。${research.search ? "可调整关注词或查看全网热榜。" : "请在 AI 平台配置中开启联网搜索，或添加 RSS 订阅。"}`
        : "暂未抓取到外部真实热点，请检查服务器外网连通性或联网搜索配置。"
    } else if (hasFocus && !research.search && activeKeywords.length > 0) {
      notice = "尚未配置联网搜索，当前仅展示命中关注词的热榜或 RSS 线索；开启搜索后可扩大检索范围。"
    }

    // 3. Dashy (dsh) Agent 自动分析：结合真实外部线索 + RAG 知识库沉淀，提炼差异化切入点
    let agentAnalyzed = false
    const shouldRunAgent = params.useAgent !== false && allRealClues.length > 0 && hasArticleApiKey(cfg)
    if (shouldRunAgent) {
      try {
        const { complete } = createArticleModel(cfg)
        const candidateClues = allRealClues.slice(0, 12)
        const clueDigest = candidateClues
          .map((item, i) => [
            `${i + 1}. [${item.sourceName}${item.matchedKeyword ? ` · 词:${item.matchedKeyword}` : ""}] ${item.title}`,
            item.summary ? `摘要：${item.summary}` : "",
            item.link ? `链接：${item.link}` : "",
          ].filter(Boolean).join("\n"))
          .join("\n\n")

        const targetCount = Math.min(5, Math.max(3, candidateClues.length))
        const prompt = [
          `你是 Dashy（dsh）智能编辑部 Agent 主编。请结合「今日全网真实热点线索」与「创作者 RAG 知识库历史素材」，挑选最值得写的 ${targetCount} 条，给出说人话、有具体落点、能衔接历史沉淀的写作切入建议。`,
          "严格禁止：禁止编造不在线索里的事件、禁止套用「这3个共识已过时」「别只看热闹」「普通人如何借势」这类空洞模板标题、禁止 emoji。",
          "每条 differentiation 必须回答：和哪个关注词有关、读者遇到什么具体问题、建议核实什么材料；不要只写‘值得关注’或‘带来启示’。没有材料证实的结论只能作为待调查的问题。",
          `创作者真实历史文章参考：${existingTitles.slice(0, 10).join("；") || "暂无"}`,
          profile.audience ? `目标读者：${profile.audience}` : "",
          activeKeywords.length > 0 ? `用户当前关注词：${activeKeywords.join("、")}` : "",
          ragBlock ? `\n创作者 RAG 知识库命中素材（请在分析中优先联动或避重）：\n${ragBlock}` : "",
          "",
          "今日真实外部线索：",
          clueDigest,
          "",
          `严格输出 JSON 数组（不要 Markdown 代码块包裹），长度 ${Math.min(targetCount, candidateClues.length)}，每项必须包含：`,
          "- sourceIndex：1-based 整数，必须对应上方真实线索序号，且各项不得重复",
          "- title：<=26字，基于该真实事件的具体文章标题（讲清具体事和观点）",
          "- angle：<=10字切入角度（如「亲历对比」「学生视角」「趋势拆解」）",
          "- differentiation：<=80字，说明为什么这条真实新闻值得写、具体从哪切入",
          "- ragConnection：<=50字，说明如何复用或呼应知识库历史素材/文章（无直接关联可写空字符串）",
          "- tags：2 个简短标签数组",
        ].filter(Boolean).join("\n")

        const reply = await complete({
          messages: [{ role: "user", content: prompt }],
          temperature: 0.5,
          stream: false,
        })
        const rawText = String(reply.data.choices?.[0]?.message?.content || "")
        const match = rawText.match(/\[[\s\S]*\]/)
        if (match) {
          const parsedAi = JSON.parse(match[0]) as Array<Record<string, unknown>>
          if (Array.isArray(parsedAi) && parsedAi.length >= 1) {
            const now = new Date().toISOString()
            const usedRefIdx = new Set<number>()
            const aiCards: RadarPitchCard[] = []
            for (let idx = 0; idx < parsedAi.length && aiCards.length < 5; idx++) {
              const item = parsedAi[idx]
              const rawIdx = typeof item.sourceIndex === "number" ? Math.floor(item.sourceIndex) - 1 : -1
              const ref = rawIdx >= 0 && rawIdx < candidateClues.length && !usedRefIdx.has(rawIdx)
                ? candidateClues[rawIdx]
                : candidateClues.find((_, ci) => !usedRefIdx.has(ci))
              if (!ref) continue
              const actualIdx = candidateClues.indexOf(ref)
              usedRefIdx.add(actualIdx)

              const title = typeof item.title === "string" && item.title.trim()
                ? item.title.trim().slice(0, 42)
                : ref.title
              const angle = typeof item.angle === "string" && item.angle.trim()
                ? item.angle.trim().slice(0, 16)
                : (ref.matchedKeyword ? `关注词 · ${ref.matchedKeyword}` : "热点切入")
              const diff = typeof item.differentiation === "string" && item.differentiation.trim()
                ? item.differentiation.trim().slice(0, 150)
                : (ref.summary || `基于「${ref.sourceName}」真实动态切入`)
              const ragConnection = typeof item.ragConnection === "string" ? item.ragConnection.trim().slice(0, 90) : ""
              const tags = Array.isArray(item.tags)
                ? item.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 3)
                : [ref.matchedKeyword || ref.sourceName].filter(Boolean)

              aiCards.push({
                id: `pitch-live-${Date.now()}-${aiCards.length + 1}`,
                title,
                angle,
                differentiation: diff,
                sourceName: ref.sourceName,
                sourceTitle: ref.title,
                sourceUrl: ref.link,
                rawMaterials: [
                  `## 真实线索：${ref.title}`,
                  `- 来源：${ref.sourceName}`,
                  ref.matchedKeyword ? `- 命中关注词：${ref.matchedKeyword}` : "",
                  ref.link ? `- 原文链接：${ref.link}` : "",
                  "",
                  "### 原文摘要",
                  ref.summary || "请点开原文链接核对细节与数据。",
                  "",
                  "### Dashy Agent 建议切入角度",
                  `${angle}：${diff}`,
                  ragConnection ? `\n### RAG 知识库联动建议\n${ragConnection}` : "",
                ].filter(Boolean).join("\n"),
                suggestedTask: [
                  `拟定标题：${title}`,
                  `切入角度：${angle}`,
                  `写作思路：${diff}`,
                  ragConnection ? `知识库联动：${ragConnection}` : "",
                  `事实来源：${ref.title}（${ref.sourceName}${ref.link ? ` ${ref.link}` : ""}）`,
                ].filter(Boolean).join("\n"),
                tags: tags.length ? tags : [ref.sourceName.slice(0, 12)],
                origin: ref.origin,
                matchedKeyword: ref.matchedKeyword,
                publishedAt: ref.publishedAt,
                generatedAt: now,
                ...(ragConnection ? { ragConnection } : {}),
                agentAnalyzed: true,
              })
            }
            if (aiCards.length > 0) {
              pitches = aiCards
              agentAnalyzed = true
            }
          }
        }
      } catch (aiErr: unknown) {
        logger.warn("TOPIC_RADAR", "Dashy Agent 真实线索分析失败，已返回真实抓取线索", {
          error: aiErr instanceof Error ? aiErr.message : String(aiErr),
        })
      }
    }

    const now = new Date().toISOString()
    const payload: RadarScanResultPayload = {
      pitches,
      scannedAt: now,
      fetchedCount: allRealClues.length,
      sourceCount: sources.length,
      webSearchCount: webSearchItems.length,
      hotBoardCount: matchedHotItems.length > 0 ? matchedHotItems.length : (primaryClues.length < 3 ? fallbackHotItems.length : 0),
      rssCount: rssItems.length,
      usedKeywords: activeKeywords,
      agentAnalyzed,
      ragUsedCount: ragReferences.length,
      ragReferences,
      ...(notice ? { notice } : {}),
    }
    setSetting(pitchesKey(userId), payload)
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
