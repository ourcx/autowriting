import crypto from "node:crypto"
import { rateLimit } from "express-rate-limit"
import { Router } from "express"
import { z } from "zod"
import { authMiddleware } from "../authMiddleware.ts"
import { listUserArticleDigests, readArticleContent, resolveArticleFiles } from "../articleStorage.ts"
import { getSetting } from "../db.ts"
import { logger } from "../logger.ts"
import { assertPublicHttpUrl } from "../utils/networkPolicy.ts"
import { readArticlePage } from "../utils/search/readArticlePage.ts"
import { getWechatAnalyticsSnapshots } from "../wechatAnalyticsStore.ts"
import { normalizeCreatorWritingProfile } from "../../shared/contentProduction.ts"
import {
  RECOMMENDED_RADAR_PRESETS,
  buildSeriesGuideDraft,
  inferAccountTopicKeywords,
  rankEvergreenCandidates,
  type HotTrendPlatform,
  type RadarFeedItem,
  type RadarSource,
} from "../../shared/growthEngine.ts"
import { resolveEffectiveAIConfig } from "../aiPlatformConfig.ts"
import { createWritingWebResearch, publicSourceUrl } from "../writingResearch.ts"
import { fetchLiveHotTrends } from "../radarHotFeeds.ts"
import {
  getRadarAutoConfig,
  hotTrendToFeedItem,
  loadSavedPitches,
  loadSources,
  runRadarScanForUser,
  saveRadarAutoConfig,
  saveSources,
  scoreHotTrendMatch,
} from "../radarService.ts"

import type { AuthedRequest } from "../types.ts"
import { radarViews } from "../../shared/radarLibrary.ts"
import { applyRadarAction, findRadarEntry, mergeStudies, readRadarPage, saveStudy, seedRadar } from "../radarLibrary.ts"
import { investigate } from "../radarStudy.ts"
import { hasArticleApiKey } from "../utils/providerKeys.ts"
import { createArticleModel } from "../utils/index.ts"

const router = Router()
router.use(authMiddleware)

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

const autoConfigSchema = z.object({
  enabled: z.boolean().optional(),
  intervalMinutes: z.union([
    z.literal(15),
    z.literal(30),
    z.literal(60),
    z.literal(180),
    z.literal(360),
  ]).optional(),
  autoAgentAnalyze: z.boolean().optional(),
}).strict()

const seriesSchema = z.object({
  articleIds: z.array(z.string().trim().min(1).max(160)).min(2, "请至少选择 2 篇文章").max(5, "一次最多编入 5 篇文章"),
  seriesTitle: z.string().trim().max(80).optional(),
})

const ALLOWED_PLATFORMS = new Set<HotTrendPlatform>(["baidu", "toutiao", "bilibili", "thepaper"])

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

router.get("/auto-config", (req, res) => {
  res.json(getRadarAutoConfig(req.user.id))
})

router.put("/auto-config", (req, res) => {
  const parsed = autoConfigSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: "自动抓取配置参数无效" })
    return
  }
  const saved = saveRadarAutoConfig(req.user.id, parsed.data)
  res.json(saved)
})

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
      url: safeUrl,
      title: "",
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
    autoConfig: getRadarAutoConfig(userId),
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

const viewSchema = z.enum(radarViews)
const libraryQuery = z.object({ view: viewSchema, page: z.coerce.number().int().min(0).max(100000).default(0) }).strict()
const actionSchema = z.object({
  view: viewSchema, ids: z.array(z.string().uuid()).min(1).max(6),
  action: z.enum(["next", "save", "ignore", "restore"]),
}).strict()
const researchSchema = z.object({ id: z.string().uuid(), aiConfig: z.record(z.string(), z.unknown()).optional() }).strict()
const studying = new Set<string>()

router.get("/library", (req, res) => {
  const input = libraryQuery.safeParse(req.query)
  if (!input.success) return res.status(400).json({ error: "选题列表参数不正确" })
  const userId = (req as AuthedRequest).user!.id
  seedRadar(userId, () => loadSavedPitches(userId).pitches)
  res.json(readRadarPage(userId, input.data.view, input.data.page, loadSources(userId)))
})

router.post("/library/action", (req, res) => {
  const input = actionSchema.safeParse(req.body)
  if (!input.success) return res.status(400).json({ error: "选题操作参数不正确" })
  const { ids, view, action } = input.data
  if (new Set(ids).size !== ids.length || (action === "next" ? view !== "ready" : ids.length !== 1)) {
    return res.status(400).json({ error: "请重新选择选题" })
  }
  if (!applyRadarAction((req as AuthedRequest).user!.id, ids, view, action)) return res.status(409).json({ error: "选题列表已更新，请重新查看" })
  res.json({ success: true })
})

// 深挖一次会检索两次并读取多篇文章，按登录账号限流，避免占用同一网络下其他作者的写作额度。
const researchLimit = rateLimit({
  windowMs: 15 * 60_000, limit: 12, keyGenerator: req => (req as AuthedRequest).user!.id,
  standardHeaders: "draft-8", legacyHeaders: false, message: { error: "深挖次数较多，请稍后再试" },
})
router.post("/library/research", researchLimit, async (req, res) => {
  const input = researchSchema.safeParse(req.body)
  if (!input.success) return res.status(400).json({ error: "请选择要深挖的选题" })
  const { id, aiConfig } = input.data
  const userId = (req as AuthedRequest).user!.id
  const entry = findRadarEntry(userId, id)
  if (!entry) return res.status(404).json({ error: "找不到该选题" })
  if (studying.has(userId)) return res.status(409).json({ error: "正在调查另一条选题，请稍后再试" })
  studying.add(userId)
  try {
    const cfg = resolveEffectiveAIConfig({ userId, role: (req as AuthedRequest).user!.role, requestConfig: aiConfig })
    const web = createWritingWebResearch(cfg)
    if (!web.search) return res.status(400).json({ error: "请先配置联网搜索" })
    const study = await investigate(entry.pitch, web, hasArticleApiKey(cfg) ? async prompt => {
      const { complete } = createArticleModel(cfg)
      const reply = await complete({ messages: [{ role: "user", content: prompt }], temperature: 0.2, stream: false }, 1, 35000)
      return String(reply.data.choices?.[0]?.message?.content || "")
    } : undefined)
    if (!study) return res.status(422).json({ error: "没有找到额外的相关资料，原有素材已保留" })
    const result = entry.pitch.discoveryAnchor && entry.study ? mergeStudies(entry.study, study) : study
    if (!saveStudy(userId, id, result)) return res.status(404).json({ error: "该选题已不存在" })
    res.json(result)
  } catch {
    logger.warn("TOPIC_RADAR", "选题深挖失败", { userId })
    res.status(502).json({ error: "暂时无法完成调查，原有素材已保留" })
  } finally {
    studying.delete(userId)
  }
})

router.get("/pitches", (req, res) => {
  res.json({
    ...loadSavedPitches(req.user.id),
    autoConfig: getRadarAutoConfig(req.user.id),
  })
})

router.post("/scan", async (req, res) => {
  try {
    const autoCfg = getRadarAutoConfig(req.user.id)
    const useAgent = req.body?.useAgent !== undefined ? Boolean(req.body.useAgent) : autoCfg.autoAgentAnalyze
    const payload = await runRadarScanForUser({
      userId: req.user.id,
      role: req.user.role,
      aiConfig: req.body?.aiConfig,
      useAgent,
    })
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
