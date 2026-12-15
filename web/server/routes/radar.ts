import crypto from "node:crypto"
import { Router } from "express"
import { z } from "zod"
import { authMiddleware } from "../authMiddleware.ts"
import { listUserArticleDigests, readArticleContent, resolveArticleFiles } from "../articleStorage.ts"
import { getSetting, setSetting } from "../db.ts"
import { logger } from "../logger.ts"
import { assertPublicHttpUrl, fetchPublicUrl } from "../utils/networkPolicy.ts"
import { readArticlePage } from "../utils/search/readArticlePage.ts"
import { getWechatAnalyticsSnapshots } from "../wechatAnalyticsStore.ts"
import { normalizeCreatorWritingProfile } from "../../shared/contentProduction.ts"
import {
  RECOMMENDED_RADAR_PRESETS,
  buildDeterministicRadarPitches,
  buildSeriesGuideDraft,
  inferAccountTopicKeywords,
  isLegacyFakeRadarPitch,
  parseFeedXml,
  rankEvergreenCandidates,
  type HotTrendItem,
  type HotTrendPlatform,
  type RadarFeedItem,
  type RadarPitchCard,
  type RadarSource,
} from "../../shared/growthEngine.ts"
import { resolveEffectiveAIConfig } from "../aiPlatformConfig.ts"
import { hasArticleApiKey } from "../utils/providerKeys.ts"
import { createArticleModel } from "../utils/index.ts"
import { createWritingWebResearch, publicSourceUrl } from "../writingResearch.ts"
import { fetchLiveHotTrends } from "../radarHotFeeds.ts"

const router = Router()
router.use(authMiddleware)

const sourcesKey = (userId: string) => `topic_radar_sources:${userId}`
const pitchesKey = (userId: string) => `topic_radar_pitches:${userId}`

const addSourceSchema = z.object({
  kind: z.enum(["keyword", "rss", "benchmark"]).default("keyword"),
  name: z.string().trim().min(1, "名称或关注词不能为空").max(80),
  url: z.string().trim().max(400).optional(),
  keywords: z.string().trim().max(160).optional(),
})

const searchSchema = z.object({
  query: z.string().trim().min(1, "请输入搜索关键词").max(80),
  aiConfig: z.record(z.string(), z.unknown()).optional(),
})

const readSourceSchema = z.object({
  url: z.string().trim().min(1, "缺少原文链接").max(2000),
})

const seriesSchema = z.object({
  articleIds: z.array(z.string().trim().min(1).max(160)).min(2, "请至少选择 2 篇文章").max(5, "一次最多编入 5 篇文章"),
  seriesTitle: z.string().trim().max(80).optional(),
})

const ALLOWED_PLATFORMS = new Set<HotTrendPlatform>(["baidu", "toutiao", "bilibili", "thepaper"])

function loadSources(userId: string): RadarSource[] {
  const raw = getSetting(sourcesKey(userId))
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is RadarSource => Boolean(item && typeof item === "object" && "id" in item && "name" in item))
}

function saveSources(userId: string, list: RadarSource[]): void {
  setSetting(sourcesKey(userId), list.slice(0, 20))
}

function loadSavedPitches(userId: string): {
  pitches: RadarPitchCard[]
  scannedAt: string | null
  fetchedCount: number
  usedKeywords: string[]
  notice?: string
} {
  const raw = getSetting(pitchesKey(userId))
  if (!raw || typeof raw !== "object") {
    return { pitches: [], scannedAt: null, fetchedCount: 0, usedKeywords: [] }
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
    notice: typeof obj.notice === "string" ? obj.notice : undefined,
  }
}

function extractKeywordsFromSources(sources: RadarSource[]): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  const push = (raw: string) => {
    const cleaned = raw.trim()
    if (!cleaned || cleaned.length < 2) return
    const key = cleaned.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    result.push(cleaned)
  }
  for (const src of sources) {
    if (!src.enabled) continue
    if (src.kind === "keyword") {
      push(src.name)
      if (src.keywords) {
        for (const k of src.keywords.split(/[,，、\s]+/)) push(k)
      }
    } else if (src.kind === "benchmark") {
      if (src.keywords) {
        for (const k of src.keywords.split(/[,，、]+/)) push(k)
      } else {
        push(src.name)
      }
    }
  }
  return result
}

function scoreHotTrendMatch(item: HotTrendItem, keywords: string[]): string | null {
  if (keywords.length === 0) return null
  const haystack = `${item.title} ${item.summary} ${item.tag || ""}`.toLowerCase()
  for (const kw of keywords) {
    const lower = kw.toLowerCase()
    if (haystack.includes(lower)) return kw
    // 支持 4 字以上词拆 2 字核心命中（如「广州大学」→ 优先整词，其次拆词）
    if (lower.length >= 4) {
      const head = lower.slice(0, 2)
      const tail = lower.slice(-2)
      if (haystack.includes(head) && haystack.includes(tail)) return kw
    }
  }
  return null
}

function hotTrendToFeedItem(item: HotTrendItem, matchedKeyword?: string): RadarFeedItem {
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

function isSearchResultPageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.toLowerCase()
    if ((host === "www.baidu.com" || host === "m.baidu.com") && parsed.pathname === "/s") return true
    if (host === "search.bilibili.com" || host === "so.toutiao.com") return true
    return false
  } catch {
    return true
  }
}

router.get("/hot", async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true"
    const platformParam = String(req.query.platform || "all").toLowerCase()
    const { items, updatedAt, platformCounts } = await fetchLiveHotTrends({ forceRefresh })
    const filtered = ALLOWED_PLATFORMS.has(platformParam as HotTrendPlatform)
      ? items.filter(item => item.platform === platformParam)
      : items
    res.json({
      items: filtered,
      updatedAt,
      platformCounts,
    })
  } catch (error: unknown) {
    logger.error("TOPIC_RADAR", "读取全网实时热榜失败", {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "实时热榜加载失败，请稍后重试" })
  }
})

router.post("/search", async (req, res) => {
  const parsed = searchSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "请输入搜索关键词" })
    return
  }

  const query = parsed.data.query
  const cfg = resolveEffectiveAIConfig({ role: req.user.role, requestConfig: parsed.data.aiConfig })
  const research = createWritingWebResearch(cfg)
  const items: RadarFeedItem[] = []
  const seenUrls = new Set<string>()
  let webSearchUsed = false

  if (research.search) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 9_000)
    try {
      const rows = await research.search(query, controller.signal)
      webSearchUsed = true
      for (const row of rows) {
        const safeUrl = publicSourceUrl(row.url)
        const title = (row.title || "").replace(/\s+/g, " ").trim()
        if (!title || !safeUrl || seenUrls.has(safeUrl)) continue
        seenUrls.add(safeUrl)
        items.push({
          sourceName: (row.source || "").trim() || new URL(safeUrl).hostname,
          title: title.slice(0, 120),
          link: safeUrl,
          summary: (row.snippet || "").replace(/\s+/g, " ").trim().slice(0, 260),
          publishedAt: row.datePublished || new Date().toISOString(),
          origin: "web_search",
          matchedKeyword: query,
        })
      }
    } catch (error: unknown) {
      logger.warn("TOPIC_RADAR", "即时联网搜索热点失败，将回退热榜检索", {
        query,
        error: error instanceof Error ? error.message : String(error),
      })
    } finally {
      clearTimeout(timer)
    }
  }

  // 同步补充实时热榜中的关键词匹配项
  try {
    const hot = await fetchLiveHotTrends()
    for (const h of hot.items) {
      if (scoreHotTrendMatch(h, [query]) && !seenUrls.has(h.url)) {
        seenUrls.add(h.url)
        items.push(hotTrendToFeedItem(h, query))
      }
    }
  } catch {
    // 忽略热榜补充失败
  }

  res.json({
    query,
    items: items.slice(0, 12),
    webSearchAvailable: Boolean(research.search),
    webSearchUsed,
    searchedAt: new Date().toISOString(),
  })
})

router.post("/read-source", async (req, res) => {
  const parsed = readSourceSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "无效链接" })
    return
  }

  let safeUrl: string
  try {
    safeUrl = (await assertPublicHttpUrl(parsed.data.url)).toString()
  } catch (error: unknown) {
    res.status(400).json({ error: error instanceof Error ? error.message : "链接不安全或格式无效" })
    return
  }

  if (isSearchResultPageUrl(safeUrl)) {
    res.json({ fetched: false, url: safeUrl, title: "", content: "" })
    return
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 7_000)
  try {
    const cfg = resolveEffectiveAIConfig({ role: req.user.role })
    const page = await readArticlePage(safeUrl, {
      signal: controller.signal,
      fullText: false,
      jinaApiKey: String(cfg.jinaApiKey || ""),
    })
    res.json({
      fetched: Boolean(page.content.trim()),
      url: page.url,
      title: page.title,
      content: page.content.slice(0, 6000),
    })
  } catch {
    res.json({ fetched: false, url: safeUrl, title: "", content: "" })
  } finally {
    clearTimeout(timer)
  }
})

router.get("/sources", (req, res) => {
  const userId = req.user.id
  const profile = normalizeCreatorWritingProfile(getSetting(`creator_writing_profile:${userId}`))
  const existingArticles = listUserArticleDigests(userId)
  const suggestedKeywords = inferAccountTopicKeywords(profile, existingArticles, 6)
  const presets: Array<Omit<RadarSource, "id" | "addedAt" | "enabled">> =
    suggestedKeywords.length > 0
      ? suggestedKeywords.map(word => ({ kind: "keyword", name: word, keywords: word }))
      : RECOMMENDED_RADAR_PRESETS

  res.json({
    sources: loadSources(userId),
    presets,
    suggestedKeywords,
    derivedFromAccount: suggestedKeywords.length > 0,
  })
})

router.post("/sources", async (req, res) => {
  const parsed = addSourceSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "参数不正确" })
    return
  }

  const { kind, name, url, keywords } = parsed.data
  let safeUrl = ""
  if (kind === "rss") {
    if (!url) {
      res.status(400).json({ error: "RSS 订阅源必须填写有效的 http/https 地址" })
      return
    }
    try {
      const checked = await assertPublicHttpUrl(url)
      safeUrl = checked.toString()
    } catch (error: unknown) {
      res.status(400).json({ error: error instanceof Error ? error.message : "订阅源地址不安全或格式不正确" })
      return
    }
  } else if (url) {
    try {
      safeUrl = (await assertPublicHttpUrl(url)).toString()
    } catch (error: unknown) {
      res.status(400).json({ error: error instanceof Error ? error.message : "链接地址不安全" })
      return
    }
  }

  const current = loadSources(req.user.id)
  if (current.length >= 20) {
    res.status(400).json({ error: "最多添加 20 个关注词或订阅源" })
    return
  }
  const source: RadarSource = {
    id: crypto.randomUUID(),
    kind,
    name,
    ...(safeUrl ? { url: safeUrl } : {}),
    ...(keywords ? { keywords } : kind === "keyword" ? { keywords: name } : {}),
    enabled: true,
    addedAt: new Date().toISOString(),
  }
  saveSources(req.user.id, [source, ...current])
  res.status(201).json(source)
})

router.delete("/sources/:id", (req, res) => {
  const targetId = String(req.params.id || "")
  const current = loadSources(req.user.id)
  const next = current.filter(item => item.id !== targetId)
  saveSources(req.user.id, next)
  res.json({ success: true, remaining: next.length })
})

router.get("/pitches", (req, res) => {
  res.json(loadSavedPitches(req.user.id))
})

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

router.post("/scan", async (req, res) => {
  try {
    const userId = req.user.id
    const sources = loadSources(userId).filter(s => s.enabled)
    const profile = normalizeCreatorWritingProfile(getSetting(`creator_writing_profile:${userId}`))
    const existingArticles = listUserArticleDigests(userId)
    const existingTitles = existingArticles.slice(0, 30).map(a => a.title)

    const userKeywords = extractKeywordsFromSources(sources)
    const inferredKeywords = userKeywords.length > 0
      ? []
      : inferAccountTopicKeywords(profile, existingArticles, 3)
    const activeKeywords = (userKeywords.length > 0 ? userKeywords : inferredKeywords).slice(0, 4)

    const cfg = resolveEffectiveAIConfig({ role: req.user.role, requestConfig: req.body?.aiConfig })
    const research = createWritingWebResearch(cfg)

    // 1. 并发执行：关注词全网实搜 + 自定义 RSS + 4 平台实时热榜
    const searchFn = research.search
    const searchJob = async (): Promise<RadarFeedItem[]> => {
      if (!searchFn || activeKeywords.length === 0) return []
      const settled = await Promise.allSettled(
        activeKeywords.slice(0, 3).map(async keyword => {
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
                publishedAt: row.datePublished || new Date().toISOString(),
                origin: "web_search",
                matchedKeyword: keyword,
              }]
            })
          } finally {
            clearTimeout(timer)
          }
        }),
      )
      return settled.flatMap(entry => (entry.status === "fulfilled" ? entry.value : []))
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

    // 从实时热榜筛选命中关注词的条目；若实搜和 RSS 总计不足 4 条，再补充实时热榜头部真新闻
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

    // 合并真实线索：优先关注词实搜 > 命中关注词的热榜 > RSS > 兜底实时热榜头部真新闻
    const primaryClues = [...webSearchItems, ...matchedHotItems, ...rssItems]
    const allRealClues = primaryClues.length >= 3
      ? primaryClues
      : [...primaryClues, ...fallbackHotItems]

    let pitches = buildDeterministicRadarPitches({
      feedItems: allRealClues,
      sources,
      profile,
      existingTitles,
      limit: 5,
    })

    let notice: string | undefined
    if (allRealClues.length === 0) {
      notice = "暂未抓取到外部真实热点，请检查服务器外网连通性或联网搜索配置。"
    } else if (primaryClues.length === 0 && activeKeywords.length > 0 && !research.search) {
      notice = `尚未配置联网搜索，已展示今日全网实时热榜真实线索（当前关注词：${activeKeywords.join("、")}）。`
    }

    // 仅当抓到了真实外部线索且已配置文章模型时，由 AI 提炼真正贴合账号的切入点（严格绑定 sourceIndex）
    if (allRealClues.length > 0 && hasArticleApiKey(cfg)) {
      try {
        const model = createArticleModel(cfg, { temperature: 0.55, maxTokens: 1800 })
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
          `你是务实的公众号主编。下面是从全网刚抓取到的真实新闻/热点线索，请从中挑选最适合该创作者的 ${targetCount} 条，给出「说人话、有具体落点」的写作切入建议。`,
          "严格禁止：禁止编造不在线索里的事件、禁止套用「2026复盘：这3个共识已过时」「别只看热闹」「普通人如何借势」这类空洞模板标题、禁止 emoji。",
          `创作者真实历史文章参考（风格与领域）：${existingTitles.slice(0, 10).join("；") || "暂无"}`,
          profile.audience ? `目标读者：${profile.audience}` : "",
          activeKeywords.length > 0 ? `用户当前关注词：${activeKeywords.join("、")}` : "",
          "",
          "今日真实外部线索：",
          clueDigest,
          "",
          `严格输出 JSON 数组（不要 Markdown 代码块包裹），长度 ${Math.min(targetCount, candidateClues.length)}，每项必须包含：`,
          "- sourceIndex：1-based 整数，必须对应上方真实线索序号，且各项不得重复",
          "- title：<=26字，基于该真实事件的具体文章标题（讲清具体事和观点）",
          "- angle：<=10字切入角度（如「亲历对比」「学生视角」「趋势拆解」）",
          "- differentiation：<=70字，说明为什么这条真实新闻值得写、具体从哪切入",
          "- tags：2 个简短标签数组",
        ].filter(Boolean).join("\n")

        const reply = await model.invoke(prompt)
        const rawText = typeof reply.content === "string"
          ? reply.content
          : Array.isArray(reply.content)
            ? reply.content.map(part => (typeof part === "string" ? part : "text" in part ? String(part.text) : "")).join("")
            : ""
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
                ? item.differentiation.trim().slice(0, 140)
                : (ref.summary || `基于「${ref.sourceName}」真实动态切入`)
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
                  "### 建议切入角度",
                  `${angle}：${diff}`,
                ].filter(Boolean).join("\n"),
                suggestedTask: [
                  `拟定标题：${title}`,
                  `切入角度：${angle}`,
                  `写作思路：${diff}`,
                  `事实来源：${ref.title}（${ref.sourceName}${ref.link ? ` ${ref.link}` : ""}）`,
                ].join("\n"),
                tags: tags.length ? tags : [ref.sourceName.slice(0, 12)],
                origin: ref.origin,
                matchedKeyword: ref.matchedKeyword,
                publishedAt: ref.publishedAt,
                generatedAt: now,
              })
            }
            if (aiCards.length > 0) pitches = aiCards
          }
        }
      } catch (aiErr: unknown) {
        logger.warn("TOPIC_RADAR", "AI 真实线索提炼失败，已直接返回真实抓取线索", {
          error: aiErr instanceof Error ? aiErr.message : String(aiErr),
        })
      }
    }

    const payload = {
      pitches,
      scannedAt: new Date().toISOString(),
      fetchedCount: allRealClues.length,
      sourceCount: sources.length,
      webSearchCount: webSearchItems.length,
      hotBoardCount: matchedHotItems.length > 0 ? matchedHotItems.length : (primaryClues.length < 3 ? fallbackHotItems.length : 0),
      rssCount: rssItems.length,
      usedKeywords: activeKeywords,
      ...(notice ? { notice } : {}),
    }
    setSetting(pitchesKey(userId), payload)
    res.json(payload)
  } catch (error: unknown) {
    logger.error("TOPIC_RADAR", "选题雷达巡航失败", {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "抓取真实热点失败，请稍后重试" })
  }
})

router.get("/evergreen", (req, res) => {
  try {
    const localArticles = listUserArticleDigests(req.user.id)
    const snapshots = getWechatAnalyticsSnapshots(req.user.id)
    const candidates = rankEvergreenCandidates(localArticles, snapshots)
    res.json({ candidates, totalArticles: localArticles.length })
  } catch (error: unknown) {
    logger.error("TOPIC_RADAR", "读取常青爆文候选失败", {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "读取常青文章列表失败" })
  }
})

router.post("/series-outline", (req, res) => {
  const parsed = seriesSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "参数不正确" })
    return
  }
  try {
    const userId = req.user.id
    const allDigests = new Map(listUserArticleDigests(userId).map(item => [item.id, item]))
    const selected: Array<{ id: string; title: string; wordCount: number; excerpt: string; firstParagraph: string }> = []

    for (const id of parsed.data.articleIds) {
      const files = resolveArticleFiles(userId, id)
      const content = readArticleContent(files.article)
      const digest = allDigests.get(id)
      const wordCount = content.article.replace(/\s+/g, "").length
      if (!digest && !content.article.trim()) {
        res.status(404).json({ error: `未找到文章：${id}` })
        return
      }
      selected.push({
        id,
        title: digest?.title || id,
        wordCount: digest?.wordCount || wordCount,
        excerpt: digest?.excerpt || content.article.slice(0, 180),
        firstParagraph: digest?.firstParagraph || content.article.slice(0, 140),
      })
    }

    const draft = buildSeriesGuideDraft(selected, parsed.data.seriesTitle)
    res.json(draft)
  } catch (error: unknown) {
    logger.error("TOPIC_RADAR", "生成系列专题合集失败", {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(400).json({ error: error instanceof Error ? error.message : "生成专题合集失败" })
  }
})

export default router
