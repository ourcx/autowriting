import crypto from "node:crypto"
import { Router } from "express"
import { z } from "zod"
import { authMiddleware } from "../authMiddleware.ts"
import { listUserArticleDigests, readArticleContent, resolveArticleFiles } from "../articleStorage.ts"
import { getSetting, setSetting } from "../db.ts"
import { logger } from "../logger.ts"
import { assertPublicHttpUrl, fetchPublicUrl } from "../utils/networkPolicy.ts"
import { getWechatAnalyticsSnapshots } from "../wechatAnalyticsStore.ts"
import { normalizeCreatorWritingProfile } from "../../shared/contentProduction.ts"
import {
  RECOMMENDED_RADAR_PRESETS,
  buildDeterministicRadarPitches,
  buildSeriesGuideDraft,
  parseFeedXml,
  rankEvergreenCandidates,
  type RadarFeedItem,
  type RadarPitchCard,
  type RadarSource,
} from "../../shared/growthEngine.ts"
import { resolveEffectiveAIConfig } from "../aiPlatformConfig.ts"
import { hasArticleApiKey } from "../utils/providerKeys.ts"
import { createArticleModel } from "../utils/index.ts"

const router = Router()
router.use(authMiddleware)

const sourcesKey = (userId: string) => `topic_radar_sources:${userId}`
const pitchesKey = (userId: string) => `topic_radar_pitches:${userId}`

const addSourceSchema = z.object({
  kind: z.enum(["rss", "benchmark"]).default("rss"),
  name: z.string().trim().min(1, "名称不能为空").max(80),
  url: z.string().trim().max(400).optional(),
  keywords: z.string().trim().max(160).optional(),
})

const seriesSchema = z.object({
  articleIds: z.array(z.string().trim().min(1).max(160)).min(2, "请至少选择 2 篇文章").max(5, "一次最多编入 5 篇文章"),
  seriesTitle: z.string().trim().max(80).optional(),
})

function loadSources(userId: string): RadarSource[] {
  const raw = getSetting(sourcesKey(userId))
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is RadarSource => Boolean(item && typeof item === "object" && "id" in item && "name" in item))
}

function saveSources(userId: string, list: RadarSource[]): void {
  setSetting(sourcesKey(userId), list.slice(0, 20))
}

function loadSavedPitches(userId: string): { pitches: RadarPitchCard[]; scannedAt: string | null; fetchedCount: number } {
  const raw = getSetting(pitchesKey(userId))
  if (!raw || typeof raw !== "object") return { pitches: [], scannedAt: null, fetchedCount: 0 }
  const obj = raw as Record<string, unknown>
  return {
    pitches: Array.isArray(obj.pitches) ? (obj.pitches as RadarPitchCard[]) : [],
    scannedAt: typeof obj.scannedAt === "string" ? obj.scannedAt : null,
    fetchedCount: typeof obj.fetchedCount === "number" ? obj.fetchedCount : 0,
  }
}

router.get("/sources", (req, res) => {
  res.json({
    sources: loadSources(req.user.id),
    presets: RECOMMENDED_RADAR_PRESETS,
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
      res.status(400).json({ error: error instanceof Error ? error.message : "对标链接地址不安全" })
      return
    }
  }

  const current = loadSources(req.user.id)
  if (current.length >= 20) {
    res.status(400).json({ error: "最多添加 20 个对标源或订阅源" })
    return
  }
  const source: RadarSource = {
    id: crypto.randomUUID(),
    kind,
    name,
    ...(safeUrl ? { url: safeUrl } : {}),
    ...(keywords ? { keywords } : {}),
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
    return parseFeedXml(text, source.name, 6).map(item => ({ ...item, sourceId: source.id }))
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
    const rssSources = sources.filter(s => s.kind === "rss" && s.url).slice(0, 10)
    const fetchedNested = await Promise.all(rssSources.map(src => fetchRssSource(src)))
    const feedItems = fetchedNested.flat()

    const profile = normalizeCreatorWritingProfile(getSetting(`creator_writing_profile:${userId}`))
    const existingArticles = listUserArticleDigests(userId)
    const existingTitles = existingArticles.slice(0, 30).map(a => a.title)

    let pitches = buildDeterministicRadarPitches({
      feedItems,
      sources,
      profile,
      existingTitles,
    })

    // 若已配置文章模型且抓到了外部素材，进一步用 AI 润色差异化切入点（失败时静默回退确定性结果）
    try {
      const cfg = resolveEffectiveAIConfig({ role: req.user.role, requestConfig: req.body?.aiConfig })
      if (hasArticleApiKey(cfg) && (feedItems.length > 0 || sources.length > 0)) {
        const model = createArticleModel(cfg, { temperature: 0.65, maxTokens: 1600 })
        const feedDigest = feedItems
          .slice(0, 10)
          .map((item, i) => `${i + 1}. [${item.sourceName}] ${item.title}\n摘要: ${item.summary}\n链接: ${item.link}`)
          .join("\n\n")
        const prompt = [
          "你是资深公众号主编，请结合创作者账号定位与刚巡航到的外部行业素材，产出 3 张「差异化选题卡」。",
          `账号读者：${profile.audience || "深度专栏读者"}`,
          `账号立场与风格：${profile.stance || "克制理性、重实操"} / ${profile.tone || "说人话"}`,
          `近期已写标题（避免撞题）：${existingTitles.slice(0, 10).join("；") || "暂无"}`,
          feedDigest ? `今日雷达抓取条目：\n${feedDigest}` : `用户关注对标方向：${sources.map(s => `${s.name}(${s.keywords || ""})`).join("；")}`,
          "严格输出 JSON 数组（不要 Markdown 代码块包裹），长度 3，每项包含：title（<=26字，克制有信息增量，禁emoji）, angle（<=10字切入角度）, differentiation（<=60字差异化判断）, sourceIndex（1-based 对应抓取条目序号，无则0）, tags（2个短标签数组）。",
        ].join("\n")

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
            pitches = parsedAi.slice(0, 3).map((item, idx) => {
              const srcIdx = typeof item.sourceIndex === "number" ? Math.floor(item.sourceIndex) - 1 : idx
              const ref = feedItems[srcIdx] || feedItems[idx]
              const fallback = pitches[idx] || pitches[0]
              const title = typeof item.title === "string" && item.title.trim() ? item.title.trim().slice(0, 40) : fallback.title
              const angle = typeof item.angle === "string" && item.angle.trim() ? item.angle.trim().slice(0, 18) : fallback.angle
              const diff = typeof item.differentiation === "string" && item.differentiation.trim()
                ? item.differentiation.trim().slice(0, 120)
                : fallback.differentiation
              const tags = Array.isArray(item.tags)
                ? item.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 3)
                : fallback.tags
              return {
                ...fallback,
                id: `pitch-ai-${Date.now()}-${idx + 1}`,
                title,
                angle,
                differentiation: diff,
                sourceName: ref?.sourceName || fallback.sourceName,
                sourceTitle: ref?.title || fallback.sourceTitle,
                sourceUrl: ref?.link || fallback.sourceUrl,
                rawMaterials: ref
                  ? `## 来源情报：${ref.sourceName}\n- 原始标题：${ref.title}\n${ref.link ? `- 原文链接：${ref.link}\n` : ""}\n### 核心摘录\n${ref.summary || "请结合原链接补充一手细节"}\n\n### 差异化方向\n${diff}`
                  : fallback.rawMaterials,
                suggestedTask: `拟定标题：${title}\n切入角度：${angle}\n差异化要求：${diff}\n来源线索：${ref?.title || fallback.sourceTitle}`,
                tags: tags.length ? tags : fallback.tags,
                generatedAt: now,
              }
            })
          }
        }
      }
    } catch (aiErr: unknown) {
      logger.warn("TOPIC_RADAR", "AI 选题卡润色失败，已回退确定性生成", {
        error: aiErr instanceof Error ? aiErr.message : String(aiErr),
      })
    }

    const payload = {
      pitches,
      scannedAt: new Date().toISOString(),
      fetchedCount: feedItems.length,
      sourceCount: sources.length,
    }
    setSetting(pitchesKey(userId), payload)
    res.json(payload)
  } catch (error: unknown) {
    logger.error("TOPIC_RADAR", "选题雷达巡航失败", {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "选题巡航失败，请稍后重试" })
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
