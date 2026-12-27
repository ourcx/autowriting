import { chromium, type Cookie, type Page } from "playwright"
import { mergeBrowserArgs, withBrowserSlot } from "./utils/browserQueue.ts"
import { parseWechatCookieJson } from "./utils/platformCookies.ts"
import { parseWechatDailyMetrics } from "./utils/wechatAnalyticsParser.ts"
import { optionalWechatCount as optionalNonNegInt, readWechatPublications, refreshPublicationBodies } from "./utils/wechatPublications.ts"
import {
  getWechatAnalyticsSnapshots,
  getWechatAnalyticsState,
  saveWechatAnalyticsSnapshot,
  saveWechatAnalyticsState,
} from "./wechatAnalyticsStore.ts"
import {
  markWechatSessionExpired,
  mergeRefreshedWechatCookies,
} from "./wechatSessionStore.ts"
import { wechatAnalyticsSchema, type WechatAnalyticsSnapshot } from "../shared/wechatAnalytics.ts"

interface WechatArticleRow {
  ref_date?: unknown
  title?: unknown
  msg_id?: unknown
  item_idx?: unknown
  total_read_uv?: unknown
  read_uv_ratio?: unknown
  like_num?: unknown
  old_like_num?: unknown
  like_uv?: unknown
  wow_num?: unknown
  wow_uv?: unknown
  comment_num?: unknown
  comment_count?: unknown
}

interface WechatArticleListResponse {
  base_resp?: { ret?: unknown }
  article_list?: WechatArticleRow[]
  next_offset?: unknown
}

interface WechatDashboardResponse {
  base_resp?: { ret?: unknown }
  all_article_stat_tendency?: { list?: unknown }
}

interface WechatUserAnalysisRow {
  date?: unknown
  ref_date?: unknown
  new_user?: unknown
  cancel_user?: unknown
  netgain_user?: unknown
  cumulate_user?: unknown
}

interface WechatUserAnalysisResponse {
  base_resp?: { ret?: unknown }
  category_list?: Array<{ list?: WechatUserAnalysisRow[] }>
  list?: WechatUserAnalysisRow[]
}

const collecting = new Set<string>()

function parseArticleRow(row: WechatArticleRow) {
  const title = typeof row.title === "string" ? row.title.trim() : ""
  const publishedAt = typeof row.ref_date === "string" ? row.ref_date.replace(/\//g, "-") : ""
  const messageId = typeof row.msg_id === "number" || typeof row.msg_id === "string" ? String(row.msg_id) : ""
  const itemIndex = typeof row.item_idx === "number" || typeof row.item_idx === "string" ? String(row.item_idx) : ""
  const readers = Number(row.total_read_uv)
  const ratio = Number(row.read_uv_ratio)
  if (!title || !messageId || !itemIndex || !Number.isSafeInteger(readers) || readers < 0 || !Number.isFinite(ratio)) {
    throw new Error("微信文章列表字段发生变化")
  }
  const likes = optionalNonNegInt(row.old_like_num ?? row.like_uv)
  const wows = optionalNonNegInt(row.wow_num ?? row.wow_uv)
  const comments = optionalNonNegInt(row.comment_num ?? row.comment_count)
  return {
    id: `${messageId}_${itemIndex}`,
    title,
    publishedAt,
    reads: readers,
    shareOfReads: Math.round((ratio <= 1 ? ratio * 100 : ratio) * 100) / 100,
    ...(likes !== undefined ? { likes } : {}),
    ...(wows !== undefined ? { wows } : {}),
    ...(comments !== undefined ? { comments } : {}),
  }
}

async function readWechatFansSummary(page: Page, token: string, startDate: string, endDate: string) {
  try {
    const url = new URL("https://mp.weixin.qq.com/misc/useranalysis")
    url.searchParams.set("begin_date", startDate)
    url.searchParams.set("end_date", endDate)
    url.searchParams.set("source", "99999999")
    url.searchParams.set("token", token)
    url.searchParams.set("lang", "zh_CN")
    url.searchParams.set("f", "json")
    url.searchParams.set("ajax", "1")
    const resp = await page.context().request.get(url.toString(), { timeout: 10000 })
    if (!resp.ok()) return undefined
    const body = await resp.json() as WechatUserAnalysisResponse
    if (body.base_resp?.ret !== undefined && body.base_resp.ret !== 0) return undefined
    const rawRows = body.category_list?.[0]?.list ?? body.list ?? []
    if (!Array.isArray(rawRows) || rawRows.length === 0) return undefined
    const daily = rawRows.flatMap(row => {
      const rawDate = typeof row.date === "string"
        ? row.date.replace(/\//g, "-")
        : typeof row.ref_date === "string"
          ? row.ref_date.replace(/\//g, "-")
          : ""
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return []
      const newFans = optionalNonNegInt(row.new_user) ?? 0
      const unfollowFans = optionalNonNegInt(row.cancel_user) ?? 0
      const netFans = Number.isSafeInteger(Number(row.netgain_user))
        ? Number(row.netgain_user)
        : newFans - unfollowFans
      const cumulateFans = optionalNonNegInt(row.cumulate_user) ?? 0
      return [{ date: rawDate, newFans, unfollowFans, netFans, cumulateFans }]
    }).sort((a, b) => a.date.localeCompare(b.date))
    if (daily.length === 0) return undefined
    const newFans = daily.reduce((sum, item) => sum + item.newFans, 0)
    const unfollowFans = daily.reduce((sum, item) => sum + item.unfollowFans, 0)
    const netFans = daily.reduce((sum, item) => sum + item.netFans, 0)
    const totalFans = daily[daily.length - 1]?.cumulateFans ?? 0
    return { totalFans, newFans, unfollowFans, netFans, daily }
  } catch {
    return undefined
  }
}

async function readWechatAccountHomeMeta(page: Page, token: string) {
  try {
    const homeUrl = `https://mp.weixin.qq.com/cgi-bin/home?t=home/index&lang=zh_CN&token=${encodeURIComponent(token)}`
    const resp = await page.context().request.get(homeUrl, { timeout: 10000 })
    if (!resp.ok()) return undefined
    const html = await resp.text()
    const pickInt = (patterns: RegExp[]): number | undefined => {
      for (const pattern of patterns) {
        const match = html.match(pattern)
        if (match?.[1]) {
          const val = Number(match[1])
          if (Number.isSafeInteger(val) && val >= 0) return val
        }
      }
      return undefined
    }
    const totalFans = pickInt([/"total_friend_cnt"\s*:\s*(\d+)/, /"user_count"\s*:\s*(\d+)/, /total_user\s*[:=]\s*["']?(\d+)/])
    const massSendLeft = pickInt([/"mass_send_left"\s*:\s*(\d+)/, /mass_send_left\s*[:=]\s*["']?(\d+)/])
    const newMessagesCount = pickInt([/"new_msg"\s*:\s*(\d+)/, /new_message\s*[:=]\s*["']?(\d+)/])
    const draftCount = pickInt([/"draft_cnt"\s*:\s*(\d+)/, /"appmsg_cnt"\s*:\s*(\d+)/])
    const publishedCount = pickInt([/"publish_cnt"\s*:\s*(\d+)/, /"sent_cnt"\s*:\s*(\d+)/])
    const serviceTypeMatch = html.match(/"service_type"\s*:\s*(\d+)/)
    const serviceType = serviceTypeMatch?.[1] === "2" ? "服务号" : serviceTypeMatch?.[1] === "1" ? "订阅号" : undefined
    const verifyMatch = html.match(/"verify_status"\s*:\s*(\d+)/)
    const verifyStatus = verifyMatch?.[1] && Number(verifyMatch[1]) > 0 ? "已认证" : undefined
    return {
      totalFans,
      accountMeta: {
        ...(serviceType ? { serviceType } : {}),
        ...(verifyStatus ? { verifyStatus } : {}),
        ...(massSendLeft !== undefined ? { massSendLeft } : {}),
        ...(draftCount !== undefined ? { draftCount } : {}),
        ...(publishedCount !== undefined ? { publishedCount } : {}),
        ...(newMessagesCount !== undefined ? { newMessagesCount } : {}),
      },
    }
  } catch {
    return undefined
  }
}

async function readAllArticles(page: Page, sourceUrl: string) {
  const articles: WechatAnalyticsSnapshot["articles"] = []
  let offset = 0
  let nextOffset: number
  do {
    const url = new URL(sourceUrl)
    url.searchParams.set("offset", String(offset))
    url.searchParams.set("count", "100")
    const response = await page.context().request.get(url.toString(), { timeout: 15000 })
    if (!response.ok()) throw new Error(`微信文章列表请求失败（HTTP ${response.status()}）`)
    const body = await response.json() as WechatArticleListResponse
    if (body.base_resp?.ret !== 0 || !Array.isArray(body.article_list)) throw new Error("微信文章列表返回异常")
    articles.push(...body.article_list.map(parseArticleRow))
    nextOffset = Number(body.next_offset) || 0
    if (nextOffset <= offset || body.article_list.length === 0) break
    offset = nextOffset
  } while (articles.length < 500)
  return { articles: articles.slice(0, 500), nextOffset }
}

async function resolveWechatToken(page: Page): Promise<string> {
  await page.goto("https://mp.weixin.qq.com/", { waitUntil: "domcontentloaded", timeout: 20000 })
  if (/login|cgi-bin\/login/i.test(page.url())) throw new Error("公众号 Cookie 已失效，请重新导出后绑定")
  const current = new URL(page.url()).searchParams.get("token")
  if (current) return current
  const token = await page.locator('a[href*="token="]').first().getAttribute("href").then(href => {
    if (!href) return ""
    return new URL(href, "https://mp.weixin.qq.com").searchParams.get("token") || ""
  }).catch(() => "")
  if (!token) throw new Error("未能从公众号登录态取得 token，请重新导出 Cookie")
  return token
}

export async function readWechatAnalyticsFromCookies(
  rawCookies: unknown,
  options: { accountKey?: string; onRefreshedCookies?: (_cookies: Cookie[], _accountName?: string | null) => void } = {},
): Promise<WechatAnalyticsSnapshot> {
  const cookies = parseWechatCookieJson(rawCookies)
  return withBrowserSlot({ label: "wechat-analytics", accountKey: options.accountKey }, async () => {
    const browser = await chromium.launch({
      headless: true,
      args: mergeBrowserArgs(["--no-sandbox", "--disable-blink-features=AutomationControlled"]),
    })
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
    try {
    await context.addCookies(cookies)
    const page = await context.newPage()
    const token = await resolveWechatToken(page)
    const analyticsUrl = new URL("https://mp.weixin.qq.com/misc/appmsganalysis")
    analyticsUrl.searchParams.set("action", "report")
    analyticsUrl.searchParams.set("type", "daily_v2")
    analyticsUrl.searchParams.set("token", token)
    analyticsUrl.searchParams.set("lang", "zh_CN")
    const articleListResponse = page.waitForResponse(response => response.url().includes("action=get_article_list"), { timeout: 20000 })
    const dashboardResponse = page.waitForResponse(response => response.url().includes("action=get_article_stat_tendency_and_source"), { timeout: 20000 })
    await page.goto(analyticsUrl.toString(), { waitUntil: "domcontentloaded", timeout: 20000 })
    const [articleResponse, dashboardResult] = await Promise.all([articleListResponse, dashboardResponse])
    const sourceUrl = articleResponse.url()
    const dashboardBody = await dashboardResult.json() as WechatDashboardResponse
    if (dashboardBody.base_resp?.ret !== 0) throw new Error("微信数据概览返回异常")
    const daily = parseWechatDailyMetrics(dashboardBody.all_article_stat_tendency?.list)
    await page.locator('input[placeholder="开始日期"]').first().waitFor({ state: "visible", timeout: 10000 })
    const [{ articles, nextOffset }, accountName, period, trafficSources, homeMeta, publications] = await Promise.all([
      readAllArticles(page, sourceUrl),
      page.locator(".account_box-panel-head__nickname").first().textContent(),
      page.locator('input[placeholder="开始日期"], input[placeholder="结束日期"]').evaluateAll(inputs =>
        inputs.slice(0, 2).map(input => (input as HTMLInputElement).value.replace(/\//g, "-")),
      ),
      page.locator('[role="img"][aria-label]').evaluateAll(elements => elements.flatMap(element => {
        const match = element.getAttribute("aria-label")?.match(/^([^,]+),\s*(\d+(?:\.\d+)?)%?\.?$/)
        return match ? [{ name: match[1].trim(), percent: Number(match[2]) }] : []
      })),
      readWechatAccountHomeMeta(page, token),
      readWechatPublications(page, token).catch(() => undefined),
    ])
    const fansData = period[0] && period[1]
      ? await readWechatFansSummary(page, token, period[0], period[1])
      : undefined
    const mergedFans = fansData
      ? {
          ...fansData,
          totalFans: fansData.totalFans > 0 ? fansData.totalFans : (homeMeta?.totalFans ?? 0),
        }
      : homeMeta?.totalFans !== undefined
        ? { totalFans: homeMeta.totalFans, newFans: 0, unfollowFans: 0, netFans: 0, daily: [] }
        : undefined
    const sumReported = (key: "likes" | "wows" | "comments") =>
      articles.length && articles.every(item => item[key] !== undefined)
        ? articles.reduce((sum, item) => sum + (item[key] ?? 0), 0) : undefined
    const interaction = { likes: sumReported("likes"), wows: sumReported("wows"), comments: sumReported("comments"), messages: homeMeta?.accountMeta.newMessagesCount }
    const hasInteraction = Object.values(interaction).some(value => value !== undefined)
    const hasAccountMeta = homeMeta && Object.keys(homeMeta.accountMeta).length > 0
    if (options.onRefreshedCookies) {
      const freshCookies = await context.cookies(["https://mp.weixin.qq.com", "https://weixin.qq.com"]).catch(() => [])
      if (freshCookies.length > 0) {
        options.onRefreshedCookies(freshCookies, accountName?.trim() || null)
      }
    }
    return wechatAnalyticsSchema.parse({
      version: 1,
      source: "wechat-browser",
      accountName: accountName?.trim(),
      collectedAt: new Date().toISOString(),
      period: { start: period[0], end: period[1] },
      scope: "period-article-list",
      metric: "period-readers",
      collection: { complete: nextOffset === 0, nextOffset },
      trafficSources,
      dashboard: { daily },
      publications: publications ? { ...publications, collectedAt: new Date().toISOString() }
        : { items: [], complete: false, unavailable: true },
      ...(mergedFans ? { fans: mergedFans } : {}),
      ...(hasInteraction ? { interaction } : {}),
      ...(hasAccountMeta ? { accountMeta: homeMeta.accountMeta } : {}),
      articles,
    })
    } finally {
      await context.close().catch(() => {})
      await browser.close().catch(() => {})
    }
  })
}

export async function collectWechatAnalytics(
  userId: string,
  rawCookies: unknown,
  options: { persistRefreshedSession?: boolean } = {},
): Promise<WechatAnalyticsSnapshot> {
  if (collecting.has(userId)) throw new Error("该账号的数据正在刷新")
  collecting.add(userId)
  const startedAt = new Date().toISOString()
  const previous = getWechatAnalyticsState(userId)
  saveWechatAnalyticsState(userId, { ...previous, status: "collecting", lastAttemptAt: startedAt, message: "正在读取微信后台数据" })
  try {
    const snapshot = await readWechatAnalyticsFromCookies(rawCookies, {
      accountKey: userId,
      onRefreshedCookies: options.persistRefreshedSession
        ? (freshCookies, accountName) => {
          mergeRefreshedWechatCookies(userId, freshCookies, {
            accountName,
            touchKeepAlive: true,
            touchUsed: true,
          })
        }
        : undefined,
    })
    const previousCatalog = getWechatAnalyticsSnapshots(userId).find(item =>
      item.accountName === snapshot.accountName && item.publications?.collectedAt)?.publications
    if (snapshot.publications?.unavailable && previousCatalog) {
      snapshot.publications = { ...previousCatalog, unavailable: true }
    } else if (snapshot.publications) {
      await refreshPublicationBodies(snapshot.publications.items, previousCatalog?.items ?? [], snapshot.collectedAt)
    }
    const saved = saveWechatAnalyticsSnapshot(userId, snapshot)
    saveWechatAnalyticsState(userId, {
      status: "succeeded",
      lastAttemptAt: startedAt,
      lastSuccessAt: saved.collectedAt,
      message: `已同步 ${saved.dashboard.daily.length} 天看板、${saved.articles.length} 篇期间阅读数据。${saved.publications?.unavailable ? "本次发表记录读取失败" : `发表记录 ${saved.publications?.items.length ?? 0} 篇`}`,
    })
    return saved
  } catch (error) {
    const message = error instanceof Error ? error.message : "微信数据采集失败"
    if (options.persistRefreshedSession && /Cookie 已失效|登录态取得 token/.test(message)) {
      markWechatSessionExpired(userId, "微信后台会话已过期，请前往账号页重新扫码连接")
    }
    saveWechatAnalyticsState(userId, { ...previous, status: "failed", lastAttemptAt: startedAt, message })
    throw error
  } finally {
    collecting.delete(userId)
  }
}
