/**
 * 历史文章导入服务（公众号已发布/草稿一键拉取 + 本地 Markdown/TXT 批量上传）
 *
 * 职责：
 * - 将微信公众号富文本 HTML 清洗转换为可读 Markdown
 * - 按标题与来源 ID 自动去重，写入当前用户私有草稿目录，绝不覆盖已有手改文章
 */
import fs from "fs"
import path from "path"
import axios from "axios"
import { DRAFTS_DIR } from "./config.ts"
import { logger } from "./logger.ts"
import { getDecryptedWechatSessionCookies } from "./wechatSessionStore.ts"

const LOG_MODULE = "HISTORY-IMPORT"
const SAFE_USER_ID_RE = /^[a-zA-Z0-9_\-\u4e00-\u9fa5]{1,120}$/
const MAX_BATCH_SIZE = 60
const MAX_ARTICLE_CHARS = 200_000

export interface HistoryArticleInput {
  title: string
  content: string
  digest?: string
  source?: "wechat_published" | "wechat_draft" | "local_upload"
  sourceId?: string
  publishedAt?: number | string
}

export interface HistoryImportResult {
  imported: number
  skipped: number
  importedTitles: string[]
  skippedTitles: string[]
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, "—")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ""
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ""
    })
}

/**
 * 将微信公众号富文本 HTML 清洗为干净的 Markdown（用于风格学习、二次编辑与个人知识库检索）
 */
export function wechatHtmlToMarkdown(html: string): string {
  if (!html || typeof html !== "string") return ""
  let text = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")

  // 保留图片 Markdown（优先 data-src，其次 src）
  text = text.replace(/<img\b[^>]*>/gi, (tag) => {
    const dataSrc = tag.match(/data-src=["']([^"']+)["']/i)?.[1]
    const src = dataSrc || tag.match(/src=["']([^"']+)["']/i)?.[1] || ""
    const alt = (tag.match(/alt=["']([^"']*)["']/i)?.[1] || "").trim()
    if (!src || src.startsWith("data:image/svg")) return ""
    return `\n\n![${alt}](${src})\n\n`
  })

  // 标题 h1-h6
  for (let level = 1; level <= 6; level++) {
    const hashes = "#".repeat(level)
    const re = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`, "gi")
    text = text.replace(re, (_m, inner: string) => {
      const clean = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim()
      return clean ? `\n\n${hashes} ${clean}\n\n` : "\n\n"
    })
  }

  // 引用块
  text = text.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => {
    const clean = decodeHtmlEntities(
      inner.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(?:p|div|section)>/gi, "\n").replace(/<[^>]+>/g, ""),
    )
    const lines = clean
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => `> ${line}`)
    return lines.length > 0 ? `\n\n${lines.join("\n")}\n\n` : "\n\n"
  })

  // 列表项
  text = text.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => {
    const clean = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim()
    return clean ? `\n- ${clean}` : ""
  })

  // 粗体与斜体
  text = text.replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_m, inner: string) => {
    const clean = inner.replace(/<[^>]+>/g, "").trim()
    return clean ? `**${clean}**` : ""
  })

  // 换行与段落分隔
  text = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|section|article|header|footer|ul|ol|tr|table)>/gi, "\n\n")
    .replace(/<hr\s*\/?>/gi, "\n\n---\n\n")
    .replace(/<[^>]+>/g, "")

  text = decodeHtmlEntities(text)

  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function normalizeTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, "")
}

function formatDatePrefix(publishedAt?: number | string): string {
  let d = new Date()
  if (typeof publishedAt === "number" && Number.isFinite(publishedAt) && publishedAt > 0) {
    // 微信 update_time 为秒级时间戳
    d = new Date(publishedAt < 1e12 ? publishedAt * 1000 : publishedAt)
  } else if (typeof publishedAt === "string" && publishedAt.trim()) {
    const parsed = Date.parse(publishedAt)
    if (Number.isFinite(parsed)) d = new Date(parsed)
  }
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}${m}${day}`
}

function sanitizeDirSlug(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|#%&{}[\]^`~]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32)
  return cleaned || "article"
}

function resolveUserDraftsDir(userId: string): string {
  if (!userId || !SAFE_USER_ID_RE.test(userId) || userId.includes("..")) {
    throw new Error("无效的用户 ID")
  }
  const base = path.resolve(DRAFTS_DIR)
  const target = path.resolve(base, userId)
  if (!target.startsWith(`${base}${path.sep}`)) {
    throw new Error("用户草稿路径非法")
  }
  return target
}

function collectExistingKeys(userDraftsDir: string): { titles: Set<string>; sourceIds: Set<string> } {
  const titles = new Set<string>()
  const sourceIds = new Set<string>()
  if (!fs.existsSync(userDraftsDir)) return { titles, sourceIds }

  for (const entry of fs.readdirSync(userDraftsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\d{8}/.test(entry.name)) continue
    const dir = path.join(userDraftsDir, entry.name)
    const titlePath = path.join(dir, "title.txt")
    if (fs.existsSync(titlePath)) {
      try {
        const t = fs.readFileSync(titlePath, "utf-8").trim()
        if (t) titles.add(normalizeTitleKey(t))
      } catch {
        // ignore
      }
    }
    const metaPath = path.join(dir, "source_meta.json")
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8")) as { sourceId?: string }
        if (meta?.sourceId) sourceIds.add(String(meta.sourceId))
      } catch {
        // ignore
      }
    }
  }
  return { titles, sourceIds }
}

export function importHistoryArticlesForUser(
  userId: string,
  items: HistoryArticleInput[],
): HistoryImportResult {
  const userDraftsDir = resolveUserDraftsDir(userId)
  if (!fs.existsSync(userDraftsDir)) fs.mkdirSync(userDraftsDir, { recursive: true })

  const existing = collectExistingKeys(userDraftsDir)
  const importedTitles: string[] = []
  const skippedTitles: string[] = []

  const limited = items.slice(0, MAX_BATCH_SIZE)
  for (let i = 0; i < limited.length; i++) {
    const item = limited[i]
    const rawTitle = (item.title || "").trim().slice(0, 120)
    const rawContent = (item.content || "").trim().slice(0, MAX_ARTICLE_CHARS)
    if (!rawContent) {
      if (rawTitle) skippedTitles.push(rawTitle)
      continue
    }

    const firstHeading = rawContent.split("\n")[0]?.replace(/^#+\s*/, "").trim().slice(0, 120) || ""
    const title = rawTitle || firstHeading || `历史文章 ${i + 1}`
    const titleKey = normalizeTitleKey(title)
    const sourceId = (item.sourceId || "").trim()

    if ((sourceId && existing.sourceIds.has(sourceId)) || existing.titles.has(titleKey)) {
      skippedTitles.push(title)
      continue
    }

    const datePrefix = formatDatePrefix(item.publishedAt)
    const slug = sanitizeDirSlug(title)
    let dirName = `${datePrefix}-${slug}`
    let articleDir = path.join(userDraftsDir, dirName)
    let suffix = 1
    while (fs.existsSync(articleDir)) {
      dirName = `${datePrefix}-${slug}-${suffix}`
      articleDir = path.join(userDraftsDir, dirName)
      suffix += 1
    }

    fs.mkdirSync(path.join(articleDir, "prompt"), { recursive: true })
    fs.mkdirSync(path.join(articleDir, "raw"), { recursive: true })
    fs.writeFileSync(path.join(articleDir, "title.txt"), title, "utf-8")

    const markdownBody = rawContent.startsWith("#") ? rawContent : `# ${title}\n\n${rawContent}`
    fs.writeFileSync(path.join(articleDir, "raw", "article_raw.md"), markdownBody, "utf-8")

    const sourceLabel = item.source === "wechat_published"
      ? "微信公众号已发布文章"
      : item.source === "wechat_draft"
        ? "微信公众号草稿箱"
        : "本地上传历史文章"
    const taskLines = [
      `文章主题：${title}`,
      `导入来源：${sourceLabel}`,
      ...(item.digest ? [`摘要：${item.digest.trim().slice(0, 300)}`] : []),
    ]
    fs.writeFileSync(path.join(articleDir, "prompt", "task.md"), taskLines.join("\n"), "utf-8")
    fs.writeFileSync(
      path.join(articleDir, "source_meta.json"),
      JSON.stringify({
        source: item.source || "local_upload",
        sourceId: sourceId || undefined,
        importedAt: new Date().toISOString(),
      }, null, 2),
      "utf-8",
    )

    existing.titles.add(titleKey)
    if (sourceId) existing.sourceIds.add(sourceId)
    importedTitles.push(title)
  }

  logger.info(LOG_MODULE, "历史文章批量导入完成", {
    userId,
    imported: importedTitles.length,
    skipped: skippedTitles.length,
  })

  return {
    imported: importedTitles.length,
    skipped: skippedTitles.length,
    importedTitles,
    skippedTitles,
  }
}

const MP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

/**
 * 从 mp.weixin.qq.com/s/... 页面 HTML 中提取 #js_content 正文区域并转为 Markdown
 */
export function extractWechatArticleBodyFromHtml(pageHtml: string): string {
  if (!pageHtml || typeof pageHtml !== "string") return ""
  const startMatch = pageHtml.match(/<div[^>]*\bid=["']js_content["'][^>]*>/i)
  if (!startMatch || startMatch.index === undefined) return ""
  const afterOpen = pageHtml.slice(startMatch.index + startMatch[0].length)
  // 用标签深度匹配找到 #js_content 对应的闭合 </div>
  let depth = 1
  let cursor = 0
  const tagRe = /<\/?div\b[^>]*>/gi
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(afterOpen)) !== null) {
    if (match[0].startsWith("</")) {
      depth -= 1
      if (depth === 0) {
        cursor = match.index
        break
      }
    } else if (!match[0].endsWith("/>")) {
      depth += 1
    }
  }
  const innerHtml = cursor > 0 ? afterOpen.slice(0, cursor) : afterOpen.slice(0, 150_000)
  return wechatHtmlToMarkdown(innerHtml)
}

function isAllowedWechatArticleUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname === "mp.weixin.qq.com"
  } catch {
    return false
  }
}

async function resolveMpTokenFromCookies(cookieHeader: string): Promise<string | null> {
  try {
    const resp = await axios.get("https://mp.weixin.qq.com/", {
      headers: {
        Cookie: cookieHeader,
        "User-Agent": MP_UA,
        Referer: "https://mp.weixin.qq.com/",
      },
      maxRedirects: 5,
      timeout: 12000,
      validateStatus: (s) => s >= 200 && s < 400,
    })
    const finalUrl = String((resp.request as { res?: { responseUrl?: string } } | undefined)?.res?.responseUrl || "")
    const fromUrl = finalUrl.match(/[?&]token=(\d+)/)?.[1]
    if (fromUrl) return fromUrl
    const html = typeof resp.data === "string" ? resp.data : ""
    const fromHtml = html.match(/token["']?\s*[:=]\s*["']?(\d{6,})/)?.[1]
    return fromHtml || null
  } catch {
    return null
  }
}

interface MpPublishedCandidate {
  title: string
  link: string
  digest: string
  sourceId: string
  updateTime?: number
}

/**
 * 通过当前用户已扫码托管的微信后台会话（Cookie）拉取已发布文章正文
 * 解决个人订阅号无认证导致官方 freepublish/batchget 返回 [48001] 或 [50002] 的限制
 */
export async function fetchWechatPublishedViaHostedSession(
  userId: string,
  limit = 20,
): Promise<{ articles: HistoryArticleInput[]; warning?: string }> {
  const cookies = getDecryptedWechatSessionCookies(userId)
  if (!cookies || cookies.length === 0) {
    return { articles: [], warning: "未检测到有效的微信扫码托管会话，无法回退拉取已发布文章" }
  }
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ")
  const token = await resolveMpTokenFromCookies(cookieHeader)
  if (!token) {
    return { articles: [], warning: "微信扫码托管会话已过期，请在「账号与资产」重新扫码连接" }
  }

  const maxItems = Math.min(Math.max(1, limit), 40)
  const candidates: MpPublishedCandidate[] = []
  let begin = 0

  while (candidates.length < maxItems) {
    const count = Math.min(20, maxItems - candidates.length)
    const listUrl =
      `https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list&search_field=null&begin=${begin}&count=${count}` +
      `&query=&fakeid=&type=101_1&free_publish_type=1&sub_action=list_ex&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1`

    let respData: Record<string, unknown>
    try {
      const resp = await axios.get<Record<string, unknown>>(listUrl, {
        headers: {
          Cookie: cookieHeader,
          "User-Agent": MP_UA,
          Referer: `https://mp.weixin.qq.com/cgi-bin/home?t=home/index&lang=zh_CN&token=${encodeURIComponent(token)}`,
        },
        timeout: 15000,
      })
      respData = resp.data || {}
    } catch (err) {
      return {
        articles: [],
        warning: `通过扫码会话拉取已发布列表失败：${err instanceof Error ? err.message : String(err)}`,
      }
    }

    const baseResp = respData.base_resp as { ret?: number; err_msg?: string } | undefined
    if (baseResp?.ret && baseResp.ret !== 0) {
      return {
        articles: [],
        warning: `微信后台返回 [${baseResp.ret}] ${baseResp.err_msg || "会话受限"}`,
      }
    }

    const rawPage = respData.publish_page
    const publishPage = typeof rawPage === "string"
      ? (JSON.parse(rawPage) as { publish_list?: Array<{ publish_info?: string }> })
      : (rawPage as { publish_list?: Array<{ publish_info?: string }> } | undefined)
    const publishList = Array.isArray(publishPage?.publish_list) ? publishPage.publish_list : []
    if (publishList.length === 0) break

    for (const entry of publishList) {
      if (!entry?.publish_info) continue
      try {
        const info = JSON.parse(entry.publish_info) as {
          appmsgex?: Array<{
            title?: string
            link?: string
            digest?: string
            aid?: string
            appmsgid?: number
            update_time?: number
          }>
        }
        const items = Array.isArray(info.appmsgex) ? info.appmsgex : []
        for (const msg of items) {
          const link = String(msg.link || "").replace(/^http:\/\//i, "https://").trim()
          const title = String(msg.title || "").trim()
          if (!link || !isAllowedWechatArticleUrl(link)) continue
          candidates.push({
            title,
            link,
            digest: String(msg.digest || "").trim(),
            sourceId: `wechat_published:${msg.aid || msg.appmsgid || link}`,
            updateTime: typeof msg.update_time === "number" ? msg.update_time : undefined,
          })
          if (candidates.length >= maxItems) break
        }
      } catch {
        // skip malformed entry
      }
      if (candidates.length >= maxItems) break
    }
    begin += publishList.length
    if (publishList.length < count) break
  }

  if (candidates.length === 0) {
    return { articles: [] }
  }

  // 并发 3 抓取每篇已发布文章正文（纯 HTTP，极低内存）
  const articles: HistoryArticleInput[] = []
  const concurrency = 3
  for (let i = 0; i < candidates.length; i += concurrency) {
    const slice = candidates.slice(i, i + concurrency)
    const settled = await Promise.allSettled(
      slice.map(async (item) => {
        const resp = await axios.get<string>(item.link, {
          headers: {
            "User-Agent": MP_UA,
            Accept: "text/html,application/xhtml+xml",
          },
          timeout: 12000,
          responseType: "text",
        })
        const md = extractWechatArticleBodyFromHtml(typeof resp.data === "string" ? resp.data : "")
        if (!md) return null
        return {
          title: item.title,
          content: md,
          digest: item.digest,
          source: "wechat_published" as const,
          sourceId: item.sourceId,
          publishedAt: item.updateTime,
        }
      }),
    )
    for (const r of settled) {
      if (r.status === "fulfilled" && r.value) {
        articles.push(r.value)
      }
    }
  }

  logger.info(LOG_MODULE, "通过微信扫码托管会话拉取已发布文章完成", {
    userId,
    candidates: candidates.length,
    fetched: articles.length,
  })
  return { articles }
}
