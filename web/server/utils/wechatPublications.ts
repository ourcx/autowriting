import { load } from "cheerio"
import type { Page } from "playwright"
import { publicWechatPublicationUrl, wechatPublicationLinkKey } from "../../shared/wechatArticleUrl.ts"
import type { WechatPublication } from "../../shared/wechatAnalytics.ts"
import { fetchPublicUrl } from "./networkPolicy.ts"
import { readBoundedPageBody } from "./search/webFetcher.ts"

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function jsonObject(value: unknown) {
  if (typeof value !== "string") return object(value)
  // 微信的合集 ID 可能以 64 位 JSON 整数返回；取原始数字文本避免跨合集误配。
  return object(JSON.parse(value, (key: string, parsed: unknown, context?: { source?: string }) =>
    /^(album_id|appmsgid|msgid|msg_id)$/.test(key) && typeof parsed === "number"
      ? context?.source ?? parsed : parsed))
}

export function optionalWechatCount(value: unknown): number | undefined {
  if (typeof value !== "number" && !(typeof value === "string" && /^\d+$/.test(value))) return undefined
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= 0 ? number : undefined
}

function positiveId(value: unknown) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return undefined
  return (typeof value === "string" || typeof value === "number") && /^[1-9]\d{0,19}$/.test(String(value)) ? String(value) : undefined
}

const dayInChina = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" })
function publicationDay(value: unknown) {
  const seconds = optionalWechatCount(value)
  return seconds && seconds <= 253402271999 ? dayInChina.format(seconds * 1000) : undefined
}

export function parseWechatPublicationPage(payload: unknown) {
  const response = object(payload)
  if (optionalWechatCount(object(response.base_resp).ret) !== 0) throw new Error("微信发表记录请求未成功")
  const page = jsonObject(response.publish_page)
  if (!Array.isArray(page.publish_list)) throw new Error("微信发表记录列表格式变化")
  const items: WechatPublication[] = []
  let skipped = false
  for (const entry of page.publish_list) {
    let info: Record<string, unknown>
    try { info = jsonObject(object(entry).publish_info) } catch { skipped = true; continue }
    const rows = info.appmsg_info ?? info.appmsgex
    if (!Array.isArray(rows)) { skipped = true; continue }
    const batch = positiveId(info.msg_id) ?? positiveId(info.msgid)
    for (const raw of rows) {
      const row = object(raw)
      const url = publicWechatPublicationUrl(String(row.content_url || row.link || "")) ?? undefined
      const params = url ? new URL(url).searchParams : undefined
      const mid = positiveId(params?.get("mid")) ?? positiveId(row.appmsgid) ?? batch
      const idx = positiveId(params?.get("idx")) ?? positiveId(row.itemidx)
      const aid = typeof row.aid === "string" && /^\d+_\d+$/.test(row.aid) ? row.aid : undefined
      const id = aid ?? (mid && idx ? `${mid}_${idx}` : undefined)
      const title = typeof row.title === "string" ? row.title.trim() : ""
      if (!id || !title) { skipped = true; continue }
      const rawAlbums = object(row.appmsg_album_info).appmsg_album_infos
      const albums = Array.isArray(rawAlbums) ? rawAlbums.flatMap(rawAlbum => {
        const album = object(rawAlbum)
        const albumId = positiveId(album.album_id)
        return albumId ? [{ id: albumId, title: String(album.title || album.album_title || "").slice(0, 160) }] : []
      }).slice(0, 32) : []
      items.push({ id, title: title.slice(0, 300), url, batchId: batch ?? id.split("_")[0], albums,
        publishedAt: publicationDay(object(info.sent_info).time ?? row.create_time),
        reads: optionalWechatCount(row.read_num), likes: optionalWechatCount(row.old_like_num),
        wows: optionalWechatCount(row.like_num), shares: optionalWechatCount(row.share_num),
        comments: optionalWechatCount(row.comment_num), reprints: optionalWechatCount(row.reprint_num),
      })
    }
  }
  return { items, skipped, batches: page.publish_list.length, total: optionalWechatCount(page.total_count) }
}

export async function collectPublicationPages(readPage: (_offset: number) => Promise<unknown>) {
  const items = new Map<string, WechatPublication>()
  let skipped = false
  for (let offset = 0; offset < 500;) {
    const page = parseWechatPublicationPage(await readPage(offset))
    skipped ||= page.skipped
    const before = items.size
    for (const item of page.items) {
      if (items.has(item.id)) skipped = true
      else items.set(item.id, item)
    }
    offset += page.batches
    const atEnd = page.total !== undefined ? offset >= page.total : page.batches < 10
    if (atEnd || !page.batches || items.size >= 500 || (page.items.length && before === items.size)) {
      if (!items.size && (skipped || !atEnd)) throw new Error("微信发表记录不完整")
      return { items: [...items.values()].slice(0, 500), complete: atEnd && !skipped && items.size <= 500 }
    }
  }
  return { items: [...items.values()], complete: false }
}

export async function readWechatPublications(page: Page, token: string) {
  try {
    return await collectPublicationPages(async offset => {
      const resp = await page.context().request.get("https://mp.weixin.qq.com/cgi-bin/appmsgpublish", {
        params: { sub: "list", begin: offset, count: 10, token, lang: "zh_CN", f: "json", ajax: 1 }, timeout: 12000,
      })
      try {
        if (!resp.ok()) throw new Error("请求失败")
        return jsonObject(await resp.text())
      } finally { await resp.dispose() }
    })
  } catch {
    // Playwright 的请求错误可能含后台链接与凭据，使用固定的业务错误。
    throw new Error("微信发表记录读取失败，请稍后重试或在账号页检查扫码连接")
  }
}

export function parseWechatBodyLinks(html: string, articleUrl: string) {
  const $ = load(html)
  const body = $("#js_content, .rich_media_content").first()
  if (!body.length || !body.text().trim() && !body.find("img, video, a").length) throw new Error("未取得微信正文")
  const canonical = $("meta[property='og:url']").attr("content") || $("link[rel='canonical']").attr("href") || ""
  const alias = publicWechatPublicationUrl(canonical) ?? undefined
  const links = new Map<string, string>()
  body.find("a[href], a[data-href]").each((_, anchor) => {
    const raw = $(anchor).attr("data-href") || $(anchor).attr("href") || ""
    if (!raw || raw.startsWith("#")) return
    let absolute: string
    try { absolute = new URL(raw, articleUrl).href } catch { return }
    const url = publicWechatPublicationUrl(absolute)
    if (url) links.set(wechatPublicationLinkKey(url), url)
  })
  links.delete(wechatPublicationLinkKey(articleUrl))
  if (alias) links.delete(wechatPublicationLinkKey(alias))
  return { alias, links: [...links.values()].slice(0, 100), truncated: links.size > 100 }
}

export async function refreshPublicationBodies(items: WechatPublication[], previous: WechatPublication[], now: string,
  readHtml = async (url: string) => {
    const response = await fetchPublicUrl(url, { signal: AbortSignal.timeout(4500) }, true)
    if (!response.ok) { await response.body?.cancel(); throw new Error("原文无法读取") }
    return readBoundedPageBody(response, true)
  },
) {
  // 仅复用同一公开链接的正文证据；每轮优先检查还没读过的原文，随后轮询较旧结果。
  const cache = new Map(previous.filter(item => item.url && item.body).map(item => [item.url, item.body]))
  for (const item of items) item.body = cache.get(item.url)
  const next = items.filter(item => item.url).sort((a, b) => (a.body?.attemptedAt ?? "").localeCompare(b.body?.attemptedAt ?? "")).slice(0, 9)
  for (let i = 0; i < next.length; i += 3) {
    await Promise.all(next.slice(i, i + 3).map(async item => {
      if (!item.url) return
      try {
        const links = parseWechatBodyLinks(await readHtml(item.url), item.url)
        item.body = { ...links, checkedAt: now, attemptedAt: now }
      } catch { item.body = { ...item.body, attemptedAt: now } }
    }))
  }
}
