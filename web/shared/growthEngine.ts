import type { CreatorWritingProfile } from "./contentProduction.ts"
import { rankWechatArticles, type WechatAnalyticsSnapshot } from "./wechatAnalytics.ts"

export interface RadarSource {
  id: string
  kind: "rss" | "benchmark"
  name: string
  url?: string
  keywords?: string
  enabled: boolean
  addedAt: string
}

export interface RadarFeedItem {
  sourceId?: string
  sourceName: string
  title: string
  link: string
  summary: string
  publishedAt: string
}

export interface RadarPitchCard {
  id: string
  title: string
  angle: string
  differentiation: string
  sourceName: string
  sourceTitle: string
  sourceUrl: string
  rawMaterials: string
  suggestedTask: string
  tags: string[]
  generatedAt: string
}

export interface DistilledRuleItem {
  id: string
  category: "title" | "opening" | "structure" | "topic" | "rhythm"
  categoryLabel: string
  rule: string
  evidence: string
  confidence: "high" | "medium"
}

export interface DistilledRulesResult {
  sampleSize: number
  topCount: number
  source: "analytics" | "local-articles"
  avgTitleLength: number
  avgShareRate: number
  idealWordRange: string
  avgH2Count: number
  topTitles: Array<{
    title: string
    reads: number
    shares: number
    shareRate: number
    wordCount: number
  }>
  rules: DistilledRuleItem[]
  profilePatch: {
    preferredStructure: string
    anglePreference: string
    tone: string
    materialPreference: string
  }
  appliedToProfile?: boolean
  generatedAt: string
}

export interface UserArticleDigest {
  id: string
  title: string
  wordCount: number
  h2Count: number
  updatedAt: string
  createdAt: string
  excerpt: string
  firstParagraph: string
}

export interface EvergreenCandidate {
  id: string
  title: string
  ageDays: number
  wordCount: number
  h2Count: number
  reads: number
  shares: number
  score: number
  tier: "evergreen-star" | "refresh-ready" | "series-material"
  tierLabel: string
  refreshReason: string
  excerpt: string
  updatedAt: string
}

export const RECOMMENDED_RADAR_PRESETS: Array<Omit<RadarSource, "id" | "addedAt" | "enabled">> = [
  {
    kind: "rss",
    name: "少数派 · 效率与数字生活",
    url: "https://sspai.com/feed",
    keywords: "效率工具,工作流,方法论",
  },
  {
    kind: "rss",
    name: "阮一峰的网络日志",
    url: "https://www.ruanyifeng.com/blog/atom.xml",
    keywords: "技术趋势,开发者,AI 观察",
  },
  {
    kind: "rss",
    name: "36氪 · 商业与科技",
    url: "https://36kr.com/feed",
    keywords: "商业案例,产品增长,行业观察",
  },
  {
    kind: "benchmark",
    name: "深度商业专栏对标（晚点/人物风）",
    keywords: "深度复盘,一手采访视角,反常识数据",
  },
]

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code)
      return Number.isFinite(n) && n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : ""
    })
}

function stripHtmlTags(raw: string): string {
  return decodeXmlEntities(raw)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function extractTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i")
  const match = re.exec(block)
  return match ? match[1].trim() : ""
}

function extractAtomLink(block: string): string {
  const alt = /<link[^>]+rel=["']alternate["'][^>]+href=["']([^"']+)["'][^>]*\/?>/i.exec(block)
  if (alt?.[1]) return decodeXmlEntities(alt[1]).trim()
  const anyHref = /<link[^>]+href=["']([^"']+)["'][^>]*\/?>/i.exec(block)
  if (anyHref?.[1]) return decodeXmlEntities(anyHref[1]).trim()
  const textLink = extractTag(block, "link")
  return stripHtmlTags(textLink)
}

/** 零依赖解析 RSS 2.0 与 Atom XML 订阅源 */
export function parseFeedXml(xml: string, sourceName: string, limit = 8): RadarFeedItem[] {
  const raw = String(xml || "")
  if (!raw.trim()) return []

  const items: RadarFeedItem[] = []
  const rssMatches = [...raw.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)]
  if (rssMatches.length > 0) {
    for (const match of rssMatches.slice(0, limit)) {
      const block = match[1]
      const title = stripHtmlTags(extractTag(block, "title"))
      if (!title) continue
      const link = stripHtmlTags(extractTag(block, "link")) || stripHtmlTags(extractTag(block, "guid"))
      const desc = stripHtmlTags(
        extractTag(block, "description") || extractTag(block, "content:encoded") || extractTag(block, "summary"),
      )
      const pub = stripHtmlTags(extractTag(block, "pubDate") || extractTag(block, "dc:date"))
      items.push({
        sourceName,
        title: title.slice(0, 120),
        link: link.slice(0, 400),
        summary: desc.slice(0, 260),
        publishedAt: pub || new Date().toISOString(),
      })
    }
    return items
  }

  const atomMatches = [...raw.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)]
  for (const match of atomMatches.slice(0, limit)) {
    const block = match[1]
    const title = stripHtmlTags(extractTag(block, "title"))
    if (!title) continue
    const link = extractAtomLink(block)
    const desc = stripHtmlTags(extractTag(block, "summary") || extractTag(block, "content"))
    const pub = stripHtmlTags(extractTag(block, "updated") || extractTag(block, "published"))
    items.push({
      sourceName,
      title: title.slice(0, 120),
      link: link.slice(0, 400),
      summary: desc.slice(0, 260),
      publishedAt: pub || new Date().toISOString(),
    })
  }
  return items
}

function detectTitlePatterns(titles: string[]): string[] {
  const patterns: string[] = []
  const hasColon = titles.filter(t => /[:：]/.test(t)).length
  const hasNumbers = titles.filter(t => /\d+/.test(t)).length
  const hasQuestion = titles.filter(t => /[？?]|为什么|如何|怎么/.test(t)).length
  const half = Math.max(1, Math.ceil(titles.length * 0.4))

  if (hasColon >= half) patterns.push("主副标题冒号结构（先定场景，再抛判断）")
  if (hasNumbers >= half) patterns.push("带具体数字锚点（增强信息密度与预期感）")
  if (hasQuestion >= half) patterns.push("反问 / 原因拆解式提问（直击决策痛点）")
  if (patterns.length === 0) patterns.push("克制陈述句 + 清晰主题词，少用情绪夸张词")
  return patterns
}

/** 从历史 Top 20% 爆文与本地成稿提炼可复用的个人高转化写作规则 */
export function distillWinningRules(
  snapshots: WechatAnalyticsSnapshot[],
  localArticles: UserArticleDigest[],
): DistilledRulesResult {
  const localById = new Map(localArticles.map(a => [a.id, a]))
  const localByTitle = new Map(localArticles.map(a => [a.title.trim(), a]))
  const latestSnapshot = snapshots[0]

  if (latestSnapshot && latestSnapshot.articles.length > 0) {
    const ranked = rankWechatArticles(latestSnapshot)
    const topCount = Math.max(1, Math.min(8, Math.ceil(ranked.length * 0.2)))
    const topSlice = ranked.slice(0, topCount)
    const dailyTotals = latestSnapshot.dashboard.daily.reduce(
      (acc, d) => ({ readers: acc.readers + d.readers, sharers: acc.sharers + d.sharers }),
      { readers: 0, sharers: 0 },
    )
    const windowShareRate = dailyTotals.readers > 0
      ? Number(((dailyTotals.sharers / dailyTotals.readers) * 100).toFixed(1))
      : 0

    const enrichedTop = topSlice.map(item => {
      const local = (item.localArticleId ? localById.get(item.localArticleId) : undefined)
        || localByTitle.get(item.title.trim())
      const estShares = windowShareRate > 0 ? Math.round((item.reads * windowShareRate) / 100) : 0
      return {
        title: item.title,
        reads: item.reads,
        shares: estShares,
        shareRate: Number(item.shareOfReads.toFixed(1)),
        wordCount: local?.wordCount || 0,
        h2Count: local?.h2Count || 0,
      }
    })

    const avgTitleLength = Math.round(
      enrichedTop.reduce((sum, item) => sum + Array.from(item.title).length, 0) / enrichedTop.length,
    )
    const avgShareRate = windowShareRate > 0
      ? windowShareRate
      : Number((enrichedTop.reduce((sum, item) => sum + item.shareRate, 0) / enrichedTop.length).toFixed(1))
    const measuredWords = enrichedTop.map(i => i.wordCount).filter(w => w > 100)
    const avgWords = measuredWords.length
      ? Math.round(measuredWords.reduce((a, b) => a + b, 0) / measuredWords.length)
      : 2200
    const lowW = Math.max(800, Math.round((avgWords * 0.8) / 100) * 100)
    const highW = Math.round((avgWords * 1.2) / 100) * 100
    const idealWordRange = `${lowW}–${highW} 字`

    const measuredH2 = enrichedTop.map(i => i.h2Count).filter(n => n > 0)
    const avgH2Count = measuredH2.length
      ? Math.max(2, Math.round(measuredH2.reduce((a, b) => a + b, 0) / measuredH2.length))
      : 4

    const titlePatterns = detectTitlePatterns(enrichedTop.map(i => i.title))
    const avgTopReads = Math.round(enrichedTop.reduce((s, i) => s + i.reads, 0) / enrichedTop.length)
    const overallReads = Math.max(1, Math.round(ranked.reduce((s, i) => s + i.reads, 0) / ranked.length))
    const liftMultiple = (avgTopReads / overallReads).toFixed(1)

    const rules: DistilledRuleItem[] = [
      {
        id: "rule-title",
        category: "title",
        categoryLabel: "标题结构",
        rule: `优先采用「${titlePatterns[0]}」，字数控制在 ${Math.max(14, avgTitleLength - 3)}–${Math.min(28, avgTitleLength + 4)} 字内以保微信两行完整展示`,
        evidence: `Top ${topCount} 篇平均标题 ${avgTitleLength} 字，平均阅读 ${avgTopReads.toLocaleString()}（为账号均值 ${liftMultiple}×）`,
        confidence: ranked.length >= 5 ? "high" : "medium",
      },
      {
        id: "rule-rhythm",
        category: "rhythm",
        categoryLabel: "篇幅与节奏",
        rule: `目标篇幅锁定 ${idealWordRange}，拆分为 ${avgH2Count} 个左右二级小节（每节 350–500 字配 1 张信息图或插图）`,
        evidence: measuredWords.length
          ? `已关联 ${measuredWords.length} 篇本地高表现原稿，平均 ${avgWords.toLocaleString()} 字 / ${avgH2Count} 个章节锚点`
          : "基于公众号深读黄金时长（3–5 分钟）与已发布样本综合估算",
        confidence: measuredWords.length >= 2 ? "high" : "medium",
      },
      {
        id: "rule-opening",
        category: "opening",
        categoryLabel: "开头与传播",
        rule: "前 120 字用具体场景或关键数字直接抛核心判断，文内至少留 1 处可独立截图转发的金句引文或数据指标卡",
        evidence: `高表现组平均分享率 ${avgShareRate}%，具备明确「金句/方法论」结构的文章二次传播显著更高`,
        confidence: "high",
      },
      {
        id: "rule-topic",
        category: "topic",
        categoryLabel: "高转化母题",
        rule: `持续深耕与《${enrichedTop[0].title.slice(0, 18)}》同类的实战复盘与决策指南，用「反常识观察 + 可落地步骤」建立系列心智`,
        evidence: `样本库共 ${ranked.length} 篇，头部 ${topCount} 篇集中贡献了主要自然分享流量`,
        confidence: ranked.length >= 5 ? "high" : "medium",
      },
    ]

    return {
      sampleSize: ranked.length,
      topCount,
      source: "analytics",
      avgTitleLength,
      avgShareRate,
      idealWordRange,
      avgH2Count,
      topTitles: enrichedTop.map(({ title, reads, shares, shareRate, wordCount }) => ({
        title,
        reads,
        shares,
        shareRate,
        wordCount,
      })),
      rules,
      profilePatch: {
        preferredStructure: `【数据验证】黄金篇幅 ${idealWordRange}，设 ${avgH2Count} 个二级小节；开头 120 字直击现场或核心判断，文内配 1 组数据卡与可转发金句。`,
        anglePreference: `【数据验证】优先「${titlePatterns[0]}」，围绕《${enrichedTop[0].title.slice(0, 16)}》类实战复盘切入，给读者可带走的决策标准。`,
        tone: "克制专业、有真实一手观察，少空泛铺垫，多具体数字与场景细节。",
        materialPreference: "优先使用真实数据对比、亲历案例与结构化复盘清单，支撑高分享率。",
      },
      generatedAt: new Date().toISOString(),
    }
  }

  // 无微信数据快照时，基于本地已写长文做结构基因诊断，仍可一键写入写作资产
  const sortedLocal = [...localArticles]
    .filter(a => a.wordCount >= 200)
    .sort((a, b) => b.wordCount - a.wordCount)
  const topLocal = sortedLocal.slice(0, Math.max(1, Math.min(5, Math.ceil(sortedLocal.length * 0.3))))
  const avgTitleLength = topLocal.length
    ? Math.round(topLocal.reduce((s, a) => s + Array.from(a.title).length, 0) / topLocal.length)
    : 20
  const avgWords = topLocal.length
    ? Math.round(topLocal.reduce((s, a) => s + a.wordCount, 0) / topLocal.length)
    : 2000
  const avgH2Count = topLocal.length
    ? Math.max(3, Math.round(topLocal.reduce((s, a) => s + a.h2Count, 0) / topLocal.length))
    : 4
  const lowW = Math.max(1000, Math.round((avgWords * 0.8) / 100) * 100)
  const highW = Math.round((avgWords * 1.2) / 100) * 100
  const idealWordRange = `${lowW}–${highW} 字`
  const titlePatterns = detectTitlePatterns(topLocal.map(a => a.title))

  return {
    sampleSize: sortedLocal.length,
    topCount: topLocal.length,
    source: "local-articles",
    avgTitleLength,
    avgShareRate: 0,
    idealWordRange,
    avgH2Count,
    topTitles: topLocal.map(a => ({
      title: a.title,
      reads: 0,
      shares: 0,
      shareRate: 0,
      wordCount: a.wordCount,
    })),
    rules: [
      {
        id: "rule-local-title",
        category: "title",
        categoryLabel: "标题习惯",
        rule: `延续你熟悉的「${titlePatterns[0]}」，标题控制在 18–26 字区间，适配微信订阅号黄金两行`,
        evidence: topLocal.length
          ? `基于你本地 ${sortedLocal.length} 篇已写文章结构统计（同步微信数据后将自动按阅读/分享 Top 20% 校准）`
          : "尚未同步微信数据或成稿，已生成通用编辑部高完读基线规则",
        confidence: "medium",
      },
      {
        id: "rule-local-structure",
        category: "structure",
        categoryLabel: "成稿结构",
        rule: `单篇维持 ${idealWordRange}、${avgH2Count} 个小节锚点，每 450 字插入图表或金句打断纯文字墙`,
        evidence: topLocal.length
          ? `代表稿件平均 ${avgWords.toLocaleString()} 字、${avgH2Count} 个二级标题`
          : "微信 375px 手机屏黄金阅读节奏建议",
        confidence: "medium",
      },
    ],
    profilePatch: {
      preferredStructure: `【写作资产基线】篇幅 ${idealWordRange}，设 ${avgH2Count} 个二级小节，首段 120 字内抛出结论，每节保留清晰要点或数据支撑。`,
      anglePreference: `【写作资产基线】偏好「${titlePatterns[0]}」，强调具体案例与差异化判断。`,
      tone: "克制清晰、说人话、有现场感，不堆砌空洞套话。",
      materialPreference: "优先引用一手观察、对比数据和可复用的方法论清单。",
    },
    generatedAt: new Date().toISOString(),
  }
}

/** 将提炼后的高转化规则安全合并进账号写作档案，不覆盖用户原有核心定位 */
export function mergeDistilledRulesIntoProfile(
  profile: CreatorWritingProfile,
  distilled: DistilledRulesResult,
): CreatorWritingProfile {
  const appendRule = (current: string, addition: string, maxLen = 300): string => {
    const cleanCurrent = current.replace(/\n?【(?:数据验证|写作资产基线)】[^\n]*/g, "").trim()
    if (!cleanCurrent) return addition.slice(0, maxLen)
    const combined = `${cleanCurrent}\n${addition}`
    return combined.length <= maxLen ? combined : `${addition.slice(0, Math.floor(maxLen * 0.6))}；${cleanCurrent}`.slice(0, maxLen)
  }

  return {
    ...profile,
    preferredStructure: appendRule(profile.preferredStructure, distilled.profilePatch.preferredStructure),
    anglePreference: appendRule(profile.anglePreference, distilled.profilePatch.anglePreference),
    tone: profile.tone.trim() ? profile.tone : distilled.profilePatch.tone,
    materialPreference: profile.materialPreference.trim()
      ? profile.materialPreference
      : distilled.profilePatch.materialPreference,
  }
}

/** 扫描存量文章与数据快照，筛选最适合「新版翻新重写」或「编成系列专题合集」的常青候选 */
export function rankEvergreenCandidates(
  localArticles: UserArticleDigest[],
  snapshots: WechatAnalyticsSnapshot[],
  nowMs = Date.now(),
): EvergreenCandidate[] {
  const metricsById = new Map<string, { reads: number; shares: number }>()
  const metricsByTitle = new Map<string, { reads: number; shares: number }>()

  for (const snap of snapshots) {
    const totals = snap.dashboard.daily.reduce(
      (acc, d) => ({ readers: acc.readers + d.readers, sharers: acc.sharers + d.sharers }),
      { readers: 0, sharers: 0 },
    )
    const ratio = totals.readers > 0 ? totals.sharers / totals.readers : 0
    for (const art of snap.articles) {
      const estShares = ratio > 0 ? Math.round(art.reads * ratio) : 0
      if (art.localArticleId && !metricsById.has(art.localArticleId)) {
        metricsById.set(art.localArticleId, { reads: art.reads, shares: estShares })
      }
      const key = art.title.trim()
      if (key && !metricsByTitle.has(key)) {
        metricsByTitle.set(key, { reads: art.reads, shares: estShares })
      }
    }
  }

  const candidates: EvergreenCandidate[] = []
  for (const art of localArticles) {
    if (art.wordCount < 150) continue
    const stats = metricsById.get(art.id) || metricsByTitle.get(art.title.trim()) || { reads: 0, shares: 0 }
    const ts = Date.parse(art.updatedAt || art.createdAt)
    const ageDays = Number.isFinite(ts) ? Math.max(0, Math.floor((nowMs - ts) / 86400000)) : 0

    // 常青分：结合阅读/分享热度、文章厚度（字数/小节）与时间沉淀（>= 180 天重点翻新）
    const trafficScore = Math.min(45, Math.round(Math.log10(stats.reads + 1) * 14 + Math.log10(stats.shares + 1) * 10))
    const depthScore = Math.min(30, Math.round((art.wordCount / 2500) * 20 + Math.min(5, art.h2Count) * 2))
    const ageScore = ageDays >= 180 ? 25 : ageDays >= 60 ? 15 : ageDays >= 14 ? 8 : 4
    const score = Math.min(100, trafficScore + depthScore + ageScore)

    let tier: EvergreenCandidate["tier"] = "series-material"
    let tierLabel = "适合编入专题合集"
    let refreshReason = `已有 ${art.wordCount.toLocaleString()} 字与 ${art.h2Count} 个章节，适合与同类文章打包成系列导读`

    if (ageDays >= 180 && (stats.reads > 0 || art.wordCount >= 1200)) {
      tier = "evergreen-star"
      tierLabel = "高潜常青爆文 · 建议翻新"
      refreshReason = stats.reads > 0
        ? `发布已过 ${ageDays} 天且历史阅读 ${stats.reads.toLocaleString()}，补入今年新案例与新数据即可再造一篇爆款`
        : `已沉淀 ${ageDays} 天、骨架完整（${art.wordCount.toLocaleString()} 字），适合做 2026 新版更新重写`
    } else if (stats.reads >= 300 || ageDays >= 60) {
      tier = "refresh-ready"
      tierLabel = "可升级翻新"
      refreshReason = stats.reads > 0
        ? `历史阅读 ${stats.reads.toLocaleString()} / 分享 ${stats.shares.toLocaleString()}，可延展进阶篇或做结构升级`
        : `距上次更新已 ${ageDays} 天，可结合近期新视角重写升级`
    }

    candidates.push({
      id: art.id,
      title: art.title,
      ageDays,
      wordCount: art.wordCount,
      h2Count: art.h2Count,
      reads: stats.reads,
      shares: stats.shares,
      score,
      tier,
      tierLabel,
      refreshReason,
      excerpt: art.excerpt,
      updatedAt: art.updatedAt,
    })
  }

  return candidates.sort((a, b) => b.score - a.score)
}

/** 基于 2–5 篇存量旧文生成结构化「系列专题导读」草稿，方便读者一站式收藏 */
export function buildSeriesGuideDraft(
  selected: Array<{ id: string; title: string; wordCount: number; excerpt: string; firstParagraph: string }>,
  customSeriesTitle?: string,
): { title: string; task: string; materials: string; article: string } {
  const totalWords = selected.reduce((sum, a) => sum + a.wordCount, 0)
  const title = (customSeriesTitle || "").trim()
    || `【深度合集】${selected[0]?.title.slice(0, 14) || "精选专题"}等 ${selected.length} 篇必读长文导览`

  const chapterBlocks = selected
    .map((item, idx) => {
      const num = String(idx + 1).padStart(2, "0")
      const lead = item.firstParagraph || item.excerpt || "围绕核心问题展开的一手拆解与实操建议。"
      return [
        `## ${num} 《${item.title}》`,
        "",
        `> [!KEY]`,
        `> 本篇约 ${item.wordCount.toLocaleString()} 字，适合按顺序精读。`,
        "",
        lead,
        "",
        `- **适合读者**：想系统理清该主题底层逻辑、少走弯路的读者`,
        `- **建议读法**：先看小节结论与数据指标，再对照自身场景做清单勾选`,
      ].join("\n")
    })
    .join("\n\n")

  const article = [
    `# ${title}`,
    "",
    `> [!SUMMARY]`,
    `> 我们把过去最具长尾价值的 ${selected.length} 篇深度长文（合计约 ${totalWords.toLocaleString()} 字）按由浅入深的逻辑重新串成一份系列导读，建议先收藏，按顺序逐篇精读。`,
    "",
    `> [!METRICS]`,
    `> ${selected.length} 篇 | 精选收录 | 专题合集`,
    `> ${(totalWords / 1000).toFixed(1)} 万字 | 累计干货 | 系统拆解`,
    `> ${Math.max(10, Math.round(totalWords / 450))} 分钟 | 建议通读 | 值得收藏`,
    "",
    "## 为什么整理这份专题导读",
    "",
    "碎片化阅读很容易让人看了很多单篇干货，却依然搭不起完整的认知框架。把相关主题的旧文重新编排成一条清晰路线，能帮新读者半小时完成体系化补课，也方便老读者随时按图索骥。",
    "",
    chapterBlocks,
    "",
    "## 写在最后：下一步阅读路线",
    "",
    "如果你刚关注本号，建议直接从第 01 篇开始按顺序阅读；如果已经读过其中一两篇，可以挑最贴近你当前问题的章节重温。欢迎在评论区留言你最想继续深挖的下一篇主题。",
  ].join("\n")

  const materials = selected
    .map((item, idx) => `### 收录篇目 ${idx + 1}：${item.title}\n- 字数：${item.wordCount}\n- 摘要：${item.excerpt}`)
    .join("\n\n")

  const task = [
    `将以下 ${selected.length} 篇已写文章整编为一篇高收藏率的「系列专题导读」合集文章：`,
    ...selected.map((item, idx) => `${idx + 1}. 《${item.title}》`),
    "要求：梳理篇与篇之间的递进关系，写出每篇的阅读看点与适用读者，并在文末设计引导收藏与评论的话题钩子。",
  ].join("\n")

  return { title, task, materials, article }
}

/** 结合抓取到的外部订阅条目、对标关键词与账号画像生成 3 张差异化选题卡（无 AI Key 时的确定性高质兜底） */
export function buildDeterministicRadarPitches(input: {
  feedItems: RadarFeedItem[]
  sources: RadarSource[]
  profile: CreatorWritingProfile
  existingTitles: string[]
}): RadarPitchCard[] {
  const now = new Date().toISOString()
  const audience = input.profile.audience.trim() || "深度专栏读者"
  const stance = input.profile.stance.trim() || "克制理性、注重一手实操与反常识复盘"
  const existingSet = new Set(input.existingTitles.map(t => t.trim()))

  const freshItems = input.feedItems.filter(item => !existingSet.has(item.title.trim()))
  const picked = freshItems.slice(0, 3)

  const cards: RadarPitchCard[] = picked.map((item, idx) => {
    const angleModes = [
      { label: "反常识复盘切入", hook: "拆解表面现象背后的真实取舍" },
      { label: "可复用方法论切入", hook: "把行业动态转成读者明天就能用的步骤清单" },
      { label: "一线案例对照切入", hook: "结合账号历史观点给出更克制的长期判断" },
    ]
    const mode = angleModes[idx % angleModes.length]
    const cleanSourceTitle = item.title.replace(/\s+/g, " ").trim()
    const pitchTitle = idx === 0
      ? `别只看热闹：从「${cleanSourceTitle.slice(0, 16)}」看清下一步真正的变化`
      : idx === 1
        ? `普通人如何借势：拆解「${cleanSourceTitle.slice(0, 16)}」背后的 3 个实操动作`
        : `深度观察：为什么「${cleanSourceTitle.slice(0, 16)}」比大家想的更关键`

    const rawMaterials = [
      `## 来源情报：${item.sourceName}`,
      `- 原始标题：${cleanSourceTitle}`,
      item.link ? `- 原文链接：${item.link}` : "",
      `- 发布时间：${item.publishedAt}`,
      "",
      "### 核心摘录",
      item.summary || "（该订阅源仅提供标题，可点击原链或联网补充核心事实）",
    ]
      .filter(Boolean)
      .join("\n")

    const suggestedTask = [
      `# 雷达选题写作任务`,
      `- 拟定标题：${pitchTitle}`,
      `- 目标读者：${audience}`,
      `- 差异化切入：${mode.label}（${mode.hook}）`,
      `- 账号立场参考：${stance}`,
      `- 参考热点线索：《${cleanSourceTitle}》（来源：${item.sourceName}）`,
      "- 写作要求：不搬运原文通稿，必须提炼出独立判断、真实数据或可执行清单；保留手机端短段与小节节奏。",
    ].join("\n")

    return {
      id: `pitch-${Date.now()}-${idx + 1}`,
      title: pitchTitle,
      angle: mode.label,
      differentiation: `面向「${audience}」，避开资讯搬运，用「${stance.slice(0, 26)}」视角${mode.hook}。`,
      sourceName: item.sourceName,
      sourceTitle: cleanSourceTitle,
      sourceUrl: item.link,
      rawMaterials,
      suggestedTask,
      tags: [item.sourceName.slice(0, 12), mode.label],
      generatedAt: now,
    }
  })

  // 如果抓取到的外部 RSS 条目不足 3 条，根据用户配置的对标关键词补足到 3 张可执行选题卡
  const benchmarkSources = input.sources.filter(s => s.enabled && (s.keywords || s.name))
  let fallbackIdx = 0
  while (cards.length < 3) {
    const src = benchmarkSources[fallbackIdx % Math.max(1, benchmarkSources.length)]
    const topicSeed = src?.keywords?.split(/[,，、]/)[0]?.trim() || src?.name || "内容增长与工作流"
    const templates = [
      {
        title: `2026 复盘：关于「${topicSeed}」，这 3 个共识其实已经过时了`,
        angle: "反常识破局",
        diff: "先列行业主流做法，再用亲身实操或成本数据指出隐藏陷阱，引发高收藏与评论讨论。",
      },
      {
        title: `从零搭一套「${topicSeed}」工作流：我踩过的坑与最终方案`,
        angle: "一手实操指南",
        diff: "用清晰时间线 + 对比柱状图交代前后效率变化，读者照抄即可落地。",
      },
      {
        title: `读完 20 篇爆款后，我总结了「${topicSeed}」最稳妥的长期打法`,
        angle: "系统化方法论",
        diff: "把零散技巧收敛成 3 条判断标准，强化账号「克制深读」的差异化心智。",
      },
    ]
    const tpl = templates[cards.length % templates.length]
    cards.push({
      id: `pitch-bench-${Date.now()}-${cards.length + 1}`,
      title: tpl.title,
      angle: tpl.angle,
      differentiation: `面向「${audience}」：${tpl.diff}`,
      sourceName: src?.name || "账号对标雷达",
      sourceTitle: `对标关键词：${topicSeed}`,
      sourceUrl: src?.url || "",
      rawMaterials: `## 选题线索\n- 对标来源：${src?.name || "行业观察"}\n- 核心主题词：${topicSeed}\n- 差异化方向：${tpl.diff}\n\n建议补充 2–3 条你的真实案例或近期数据截图后再成稿。`,
      suggestedTask: `围绕「${topicSeed}」撰写一篇 2000 字左右的深度专栏：\n- 拟定标题：${tpl.title}\n- 切入角度：${tpl.angle}\n- 差异化要求：${tpl.diff}`,
      tags: [topicSeed.slice(0, 12), tpl.angle],
      generatedAt: now,
    })
    fallbackIdx += 1
  }

  return cards.slice(0, 3)
}
