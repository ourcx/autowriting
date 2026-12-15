import { logger } from "./logger.ts"
import type { HotTrendItem, HotTrendPlatform } from "../shared/growthEngine.ts"

const LOG_MODULE = "RADAR-HOT"
const CACHE_TTL_MS = 5 * 60 * 1000
const FETCH_TIMEOUT_MS = 6_000
const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

export const HOT_PLATFORM_META: Record<HotTrendPlatform, { label: string; endpoint: string }> = {
  baidu: {
    label: "百度热搜",
    endpoint: "https://top.baidu.com/api/board?platform=pc&tab=realtime",
  },
  toutiao: {
    label: "今日头条",
    endpoint: "https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc",
  },
  bilibili: {
    label: "B站热搜",
    endpoint: "https://app.bilibili.com/x/v2/search/trending/ranking?limit=15",
  },
  thepaper: {
    label: "澎湃热点",
    endpoint: "https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar",
  },
}

function formatHotNumber(raw: unknown): string | undefined {
  const num = Number(raw)
  if (!Number.isFinite(num) || num <= 0) return undefined
  if (num >= 100_000_000) return `${(num / 100_000_000).toFixed(1)}亿`
  if (num >= 10_000) return `${Math.round(num / 10_000)}万`
  return String(Math.round(num))
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return ""
  return raw.replace(/\s+/g, " ").trim().slice(0, maxLen)
}

export function parseBaiduHotPayload(payload: unknown, limit = 18): HotTrendItem[] {
  const data = payload as { data?: { cards?: Array<{ content?: Array<Record<string, unknown>> }> } }
  const rawList = data?.data?.cards?.[0]?.content
  if (!Array.isArray(rawList)) return []

  const items: HotTrendItem[] = []
  for (const row of rawList) {
    if (items.length >= limit) break
    const title = cleanText(row.word || row.query, 80)
    if (!title) continue
    const summary = cleanText(row.desc, 180)
    const rawUrl = cleanText(row.rawUrl || row.url, 500)
    const url = rawUrl && /^https?:\/\//i.test(rawUrl)
      ? rawUrl
      : `https://www.baidu.com/s?wd=${encodeURIComponent(title)}`
    const tagCode = String(row.hotTag || "")
    const tag = tagCode === "3" ? "热" : tagCode === "1" ? "新" : tagCode === "2" ? "沸" : undefined
    items.push({
      id: `baidu-${items.length + 1}`,
      platform: "baidu",
      platformLabel: HOT_PLATFORM_META.baidu.label,
      rank: items.length + 1,
      title,
      summary,
      hotValue: formatHotNumber(row.hotScore),
      url,
      tag,
    })
  }
  return items
}

export function parseToutiaoHotPayload(payload: unknown, limit = 18): HotTrendItem[] {
  const data = payload as { data?: Array<Record<string, unknown>> }
  const rawList = data?.data
  if (!Array.isArray(rawList)) return []

  const items: HotTrendItem[] = []
  for (const row of rawList) {
    if (items.length >= limit) break
    const title = cleanText(row.Title, 80)
    if (!title) continue
    let url = cleanText(row.Url, 500)
    if (url) {
      try {
        const parsed = new URL(url)
        // 去掉追踪参数，保持链接干净可读
        if (parsed.pathname.startsWith("/trending/")) {
          url = `${parsed.origin}${parsed.pathname}`
        }
      } catch {
        url = ""
      }
    }
    if (!url || !/^https?:\/\//i.test(url)) {
      url = `https://so.toutiao.com/search?keyword=${encodeURIComponent(title)}`
    }
    const labelRaw = String(row.Label || "").toLowerCase()
    const tag = labelRaw === "hot" || labelRaw === "boiling" ? "热" : labelRaw === "new" ? "新" : undefined
    const rawSummary = cleanText(row.Abstract || row.QueryWord, 180)
    items.push({
      id: `toutiao-${String(row.ClusterId || items.length + 1)}`,
      platform: "toutiao",
      platformLabel: HOT_PLATFORM_META.toutiao.label,
      rank: items.length + 1,
      title,
      summary: rawSummary === title ? "" : rawSummary,
      hotValue: formatHotNumber(row.HotValue),
      url,
      tag,
    })
  }
  return items
}

export function parseBilibiliHotPayload(payload: unknown, limit = 15): HotTrendItem[] {
  const data = payload as { data?: { list?: Array<Record<string, unknown>> } }
  const rawList = data?.data?.list
  if (!Array.isArray(rawList)) return []

  const items: HotTrendItem[] = []
  for (const row of rawList) {
    if (items.length >= limit) break
    const title = cleanText(row.show_name || row.keyword, 80)
    if (!title) continue
    const keyword = cleanText(row.keyword || title, 80)
    items.push({
      id: `bilibili-${items.length + 1}`,
      platform: "bilibili",
      platformLabel: HOT_PLATFORM_META.bilibili.label,
      rank: items.length + 1,
      title,
      summary: "",
      url: `https://search.bilibili.com/all?keyword=${encodeURIComponent(keyword)}`,
      tag: row.icon ? "热" : undefined,
    })
  }
  return items
}

export function parseThePaperHotPayload(payload: unknown, limit = 15): HotTrendItem[] {
  const data = payload as { data?: { hotNews?: Array<Record<string, unknown>> } }
  const rawList = data?.data?.hotNews
  if (!Array.isArray(rawList)) return []

  const items: HotTrendItem[] = []
  for (const row of rawList) {
    if (items.length >= limit) break
    const title = cleanText(row.name, 90)
    const contId = cleanText(row.contId, 40)
    if (!title || !contId) continue
    const nodeName = cleanText((row.nodeInfo as { name?: string } | undefined)?.name, 20)
    const pubTime = cleanText(row.pubTime, 30)
    items.push({
      id: `thepaper-${contId}`,
      platform: "thepaper",
      platformLabel: HOT_PLATFORM_META.thepaper.label,
      rank: items.length + 1,
      title,
      summary: "",
      url: `https://www.thepaper.cn/newsDetail_forward_${encodeURIComponent(contId)}`,
      publishedAt: pubTime || undefined,
      tag: nodeName || undefined,
    })
  }
  return items
}

interface HotCacheEntry {
  fetchedAt: number
  updatedAt: string
  items: HotTrendItem[]
  platformCounts: Record<HotTrendPlatform, number>
}

let cachedHotTrends: HotCacheEntry | null = null

async function fetchSingleBoard(
  platform: HotTrendPlatform,
  fetchImpl: typeof fetch,
): Promise<HotTrendItem[]> {
  const { endpoint } = HOT_PLATFORM_META[platform]
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const resp = await fetchImpl(endpoint, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json, text/plain, */*",
      },
      signal: controller.signal,
    })
    if (!resp.ok) return []
    const json = await resp.json()
    if (platform === "baidu") return parseBaiduHotPayload(json)
    if (platform === "toutiao") return parseToutiaoHotPayload(json)
    if (platform === "bilibili") return parseBilibiliHotPayload(json)
    return parseThePaperHotPayload(json)
  } catch (error) {
    logger.warn(LOG_MODULE, `抓取 ${platform} 实时热榜失败`, {
      error: error instanceof Error ? error.message : String(error),
    })
    return []
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchLiveHotTrends(options: {
  forceRefresh?: boolean
  fetchImpl?: typeof fetch
} = {}): Promise<{
  items: HotTrendItem[]
  updatedAt: string
  platformCounts: Record<HotTrendPlatform, number>
}> {
  const now = Date.now()
  if (
    !options.forceRefresh
    && !options.fetchImpl
    && cachedHotTrends
    && now - cachedHotTrends.fetchedAt < CACHE_TTL_MS
  ) {
    return {
      items: cachedHotTrends.items,
      updatedAt: cachedHotTrends.updatedAt,
      platformCounts: cachedHotTrends.platformCounts,
    }
  }

  const doFetch = options.fetchImpl ?? fetch
  const platforms: HotTrendPlatform[] = ["baidu", "toutiao", "bilibili", "thepaper"]
  const settled = await Promise.all(platforms.map(p => fetchSingleBoard(p, doFetch)))

  const platformCounts: Record<HotTrendPlatform, number> = {
    baidu: settled[0].length,
    toutiao: settled[1].length,
    bilibili: settled[2].length,
    thepaper: settled[3].length,
  }

  // 交错混排便于「全部」视图一眼看到多平台热点，并保留每平台的真实排名
  const interleaved: HotTrendItem[] = []
  const maxLen = Math.max(...settled.map(list => list.length), 0)
  for (let i = 0; i < maxLen; i++) {
    for (const list of settled) {
      if (list[i]) interleaved.push(list[i])
    }
  }

  const updatedAt = new Date().toISOString()
  if (!options.fetchImpl && interleaved.length > 0) {
    cachedHotTrends = {
      fetchedAt: now,
      updatedAt,
      items: interleaved,
      platformCounts,
    }
  }

  return { items: interleaved, updatedAt, platformCounts }
}
