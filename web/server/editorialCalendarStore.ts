/**
 * 编辑部排期日历存储与已推送状态自动同步服务
 * - 统一管理每位用户的排期映射（SQLite settings['editorial_calendar:<userId>']）
 * - 在推送微信草稿、发布微信/头条/小红书时自动将对应稿件标记为「已推送 (published)」
 * - 支持自动同步本地 article_workflow、微信数据分析快照、以及已授权微信公众号草稿箱/已发布列表
 */
import {
  findArticleIdByTitle,
  listUserArticleDigests,
  readArticleContent,
  readArticleWorkflow,
  resolveArticleFiles,
} from "./articleStorage.ts"
import { getSetting, setSetting } from "./db.ts"
import { getWechatAnalyticsSnapshots } from "./wechatAnalyticsStore.ts"
import type {
  EditorialScheduleItem,
  EditorialSchedulePlatform,
} from "../shared/editorialStudio.ts"

const calendarKey = (userId: string) => `editorial_calendar:${userId}`

export interface RemotePublishedSyncEntry {
  title: string
  date: string
  platform: EditorialSchedulePlatform
  source: "wechat_draft" | "wechat_published"
}

export interface SyncCalendarResult {
  map: Record<string, EditorialScheduleItem>
  syncedCount: number
  workflowMatched: number
  analyticsMatched: number
  wechatDraftMatched: number
  wechatPublishedMatched: number
}

function normalizeTitleKey(raw: string): string {
  return String(raw || "")
    .replace(/^#+\s*/, "")
    .replace(/[\s\u3000·•\-—_：:，,。！？!?“”"'《》【】()（）]/g, "")
    .trim()
    .toLowerCase()
}

function formatLocalIsoDay(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function toIsoDay(value?: string | number | null): string {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value
    const d = new Date(ms)
    if (!Number.isNaN(d.getTime())) return formatLocalIsoDay(d)
  }
  if (typeof value === "string") {
    const match = value.trim().match(/^(\d{4}-\d{2}-\d{2})/)
    if (match) return match[1]
    const parsed = new Date(value)
    if (!Number.isNaN(parsed.getTime())) return formatLocalIsoDay(parsed)
  }
  return formatLocalIsoDay(new Date())
}

export function loadEditorialScheduleMap(userId: string): Record<string, EditorialScheduleItem> {
  const raw = getSetting(calendarKey(userId))
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  return { ...(raw as Record<string, EditorialScheduleItem>) }
}

export function saveEditorialScheduleMap(
  userId: string,
  map: Record<string, EditorialScheduleItem>,
): void {
  setSetting(calendarKey(userId), map)
}

function upsertPublishedInMap(
  map: Record<string, EditorialScheduleItem>,
  input: {
    articleId: string
    date: string
    platform: EditorialSchedulePlatform
    note?: string
  },
): boolean {
  const existing = map[input.articleId]
  const nextPlatforms = existing
    ? ([...new Set([...existing.platforms, input.platform])] as EditorialSchedulePlatform[])
    : [input.platform]

  if (
    existing &&
    existing.status === "published" &&
    existing.platforms.length === nextPlatforms.length
  ) {
    return false
  }

  map[input.articleId] = {
    articleId: input.articleId,
    scheduledDate: existing?.scheduledDate || input.date,
    status: "published",
    platforms: nextPlatforms,
    note: existing?.note || input.note || "",
    updatedAt: new Date().toISOString(),
  }
  return true
}

/** 推送微信草稿或完成平台发布时，自动在编辑部日历标记为「已推送」 */
export function markArticleCalendarPublished(input: {
  userId: string
  articleId?: string | null
  title?: string | null
  date?: string | number | null
  platform?: EditorialSchedulePlatform
  note?: string
}): EditorialScheduleItem | null {
  const userId = String(input.userId || "").trim()
  if (!userId) return null

  let targetArticleId = typeof input.articleId === "string" ? input.articleId.trim() : ""
  if (!targetArticleId && input.title) {
    targetArticleId = findArticleIdByTitle(userId, input.title) || ""
  }
  if (!targetArticleId) return null

  const map = loadEditorialScheduleMap(userId)
  const changed = upsertPublishedInMap(map, {
    articleId: targetArticleId,
    date: toIsoDay(input.date),
    platform: input.platform || "wechat",
    note: input.note,
  })
  if (changed) {
    saveEditorialScheduleMap(userId, map)
  }
  return map[targetArticleId] || null
}

/**
 * 自动同步当前用户的已推送 / 已发布记录到编辑部日历：
 * 1. 本地 article_workflow*.json（曾成功推送微信草稿箱的稿件）
 * 2. 微信数据分析快照 wechat_analytics（已同步的公众号发布文章）
 * 3. 可选：已授权账号实时拉取的微信草稿箱 / 已发布列表
 */
export function syncPublishedArticlesToCalendar(
  userId: string,
  remoteEntries: RemotePublishedSyncEntry[] = [],
): SyncCalendarResult {
  const map = loadEditorialScheduleMap(userId)
  const digests = listUserArticleDigests(userId)
  const digestById = new Map(digests.map(d => [d.id, d]))
  const idByNormTitle = new Map<string, string>()

  for (const digest of digests) {
    const norm = normalizeTitleKey(digest.title)
    if (norm && !idByNormTitle.has(norm)) {
      idByNormTitle.set(norm, digest.id)
    }
  }

  let syncedCount = 0
  let workflowMatched = 0
  let analyticsMatched = 0
  let wechatDraftMatched = 0
  let wechatPublishedMatched = 0

  // 1. 扫描本地 article_workflow.json 中的微信草稿推送记录
  for (const digest of digests) {
    try {
      const files = resolveArticleFiles(userId, digest.id)
      const content = readArticleContent(files.article)
      const workflow = readArticleWorkflow(files.article, content)
      const pushedAt =
        workflow.wechatDraftAt ||
        workflow.firstWechatDraftAt ||
        (workflow.draftReceipt?.status === "succeeded" ? workflow.draftReceipt.at : undefined)

      if (pushedAt) {
        workflowMatched += 1
        if (
          upsertPublishedInMap(map, {
            articleId: digest.id,
            date: toIsoDay(pushedAt),
            platform: "wechat",
            note: "已推送至微信草稿箱",
          })
        ) {
          syncedCount += 1
        }
      }
    } catch {
      // 单篇元数据损坏时跳过，不影响其余文章同步
    }
  }

  // 2. 扫描微信数据快照中的已发布文章
  const snapshots = getWechatAnalyticsSnapshots(userId)
  for (const snapshot of snapshots) {
    for (const item of snapshot.articles) {
      const matchedId =
        (item.localArticleId && digestById.has(item.localArticleId) ? item.localArticleId : undefined) ||
        idByNormTitle.get(normalizeTitleKey(item.title))
      if (!matchedId) continue
      analyticsMatched += 1
      if (
        upsertPublishedInMap(map, {
          articleId: matchedId,
          date: toIsoDay(item.publishedAt),
          platform: "wechat",
          note: "已同步公众号发布记录",
        })
      ) {
        syncedCount += 1
      }
    }
  }

  // 3. 匹配已授权账号实时拉取的微信草稿箱 / 已发布列表
  for (const entry of remoteEntries) {
    const norm = normalizeTitleKey(entry.title)
    if (!norm) continue
    let matchedId = idByNormTitle.get(norm)
    if (!matchedId && norm.length >= 6) {
      // 兼容微信草稿标题 32 字截断匹配，双方均至少 6 字避免短标题误命中
      for (const [candidateNorm, candidateId] of idByNormTitle.entries()) {
        if (
          candidateNorm.length >= 6 &&
          (candidateNorm.startsWith(norm) || norm.startsWith(candidateNorm))
        ) {
          matchedId = candidateId
          break
        }
      }
    }
    if (!matchedId) continue
    if (entry.source === "wechat_draft") wechatDraftMatched += 1
    else wechatPublishedMatched += 1

    if (
      upsertPublishedInMap(map, {
        articleId: matchedId,
        date: toIsoDay(entry.date),
        platform: entry.platform,
        note: entry.source === "wechat_published" ? "公众号已正式发布" : "已同步微信草稿箱",
      })
    ) {
      syncedCount += 1
    }
  }

  if (syncedCount > 0) {
    saveEditorialScheduleMap(userId, map)
  }

  return {
    map,
    syncedCount,
    workflowMatched,
    analyticsMatched,
    wechatDraftMatched,
    wechatPublishedMatched,
  }
}
