import { Router } from "express"
import axios from "axios"
import { z } from "zod"
import { authMiddleware } from "../authMiddleware.ts"
import { listUserArticleDigests } from "../articleStorage.ts"
import {
  loadEditorialScheduleMap,
  saveEditorialScheduleMap,
  syncPublishedArticlesToCalendar,
  type RemotePublishedSyncEntry,
} from "../editorialCalendarStore.ts"
import { getWechatAccessToken } from "./wechat.ts"
import { logger } from "../logger.ts"
import type {
  EditorialCalendarArticle,
  EditorialScheduleItem,
} from "../../shared/editorialStudio.ts"

const router = Router()
router.use(authMiddleware)

const upsertScheduleSchema = z.object({
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "排期日期格式须为 YYYY-MM-DD"),
  status: z.enum(["idea", "drafting", "ready", "published"]).default("drafting"),
  platforms: z
    .array(z.enum(["wechat", "toutiao", "xiaohongshu"]))
    .min(1, "请至少选择一个发布平台")
    .max(3)
    .default(["wechat"]),
  note: z.string().trim().max(240).default(""),
})

function buildCalendarPayload(
  userId: string,
  scheduleMap: Record<string, EditorialScheduleItem>,
): { articles: EditorialCalendarArticle[]; schedules: EditorialScheduleItem[] } {
  const digests = listUserArticleDigests(userId)
  const articles: EditorialCalendarArticle[] = digests.map(art => ({
    id: art.id,
    title: art.title,
    wordCount: art.wordCount,
    h2Count: art.h2Count,
    updatedAt: art.updatedAt,
    schedule: scheduleMap[art.id] || null,
  }))
  return {
    articles,
    schedules: Object.values(scheduleMap),
  }
}

function unixSecondsToIsoDate(sec: unknown): string {
  const n = Number(sec)
  const d = Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

router.get("/", (req, res) => {
  try {
    const userId = req.user.id
    // 加载日历时自动同步本地草稿推送记录与微信数据快照中的已推送稿件
    const synced = syncPublishedArticlesToCalendar(userId)
    res.json(buildCalendarPayload(userId, synced.map))
  } catch (error: unknown) {
    logger.error("EDITORIAL_CALENDAR", "读取编辑部日历失败", {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "读取编辑部排期日历失败" })
  }
})

/**
 * POST /api/calendar/sync-published
 * 将本地推送记录、微信分析快照，以及已授权公众号的草稿箱 / 已发布文章同步到日历并标为「已推送」
 */
router.post("/sync-published", async (req, res) => {
  const userId = req.user.id
  const appId = String(req.headers["x-wx-appid"] || "").trim()
  const appSecret = String(req.headers["x-wx-appsecret"] || "").trim()
  const remoteEntries: RemotePublishedSyncEntry[] = []
  const warnings: string[] = []

  try {
    if (appId && appSecret) {
      try {
        const token = await getWechatAccessToken(appId, appSecret)

        // 1. 拉取公众号草稿箱（最多 3 页 × 20 = 60 条）
        for (let offset = 0; offset < 60; offset += 20) {
          const draftResp = await axios.post<{
            errcode?: number
            errmsg?: string
            total_count?: number
            item?: Array<{
              update_time?: number
              content?: { news_item?: Array<{ title?: string }> }
            }>
          }>(
            "https://api.weixin.qq.com/cgi-bin/draft/batchget",
            { offset, count: 20, no_content: 1 },
            { params: { access_token: token }, timeout: 10_000 },
          )
          if (draftResp.data.errcode && draftResp.data.errcode !== 0) {
            warnings.push(`微信草稿箱读取受限（${draftResp.data.errcode}）`)
            break
          }
          const items = draftResp.data.item || []
          for (const item of items) {
            const date = unixSecondsToIsoDate(item.update_time)
            for (const news of item.content?.news_item || []) {
              if (news.title?.trim()) {
                remoteEntries.push({
                  title: news.title.trim(),
                  date,
                  platform: "wechat",
                  source: "wechat_draft",
                })
              }
            }
          }
          if (items.length < 20 || offset + 20 >= (draftResp.data.total_count ?? 0)) break
        }

        // 2. 拉取已授权公众号的已发布列表（未认证号 48001 优雅降级）
        for (let offset = 0; offset < 60; offset += 20) {
          const pubResp = await axios.post<{
            errcode?: number
            errmsg?: string
            total_count?: number
            item?: Array<{
              update_time?: number
              content?: { news_item?: Array<{ title?: string }> }
            }>
          }>(
            "https://api.weixin.qq.com/cgi-bin/freepublish/batchget",
            { offset, count: 20, no_content: 1 },
            { params: { access_token: token }, timeout: 10_000 },
          )
          if (pubResp.data.errcode && pubResp.data.errcode !== 0) {
            if (pubResp.data.errcode === 48001) {
              warnings.push("当前公众号未开通已发布列表 API 权限，已同步草稿箱与本地记录")
            } else {
              warnings.push(`公众号已发布列表读取受限（${pubResp.data.errcode}）`)
            }
            break
          }
          const items = pubResp.data.item || []
          for (const item of items) {
            const date = unixSecondsToIsoDate(item.update_time)
            for (const news of item.content?.news_item || []) {
              if (news.title?.trim()) {
                remoteEntries.push({
                  title: news.title.trim(),
                  date,
                  platform: "wechat",
                  source: "wechat_published",
                })
              }
            }
          }
          if (items.length < 20 || offset + 20 >= (pubResp.data.total_count ?? 0)) break
        }
      } catch (wxError: unknown) {
        logger.warn("EDITORIAL_CALENDAR", "拉取公众号远程列表失败，已回退本地记录同步", {
          userId,
          error: wxError instanceof Error ? wxError.message : String(wxError),
        })
        warnings.push("公众号接口暂不可用，已完成本地推送记录与数据快照同步")
      }
    }

    const synced = syncPublishedArticlesToCalendar(userId, remoteEntries)
    const payload = buildCalendarPayload(userId, synced.map)

    res.json({
      syncedCount: synced.syncedCount,
      workflowMatched: synced.workflowMatched,
      analyticsMatched: synced.analyticsMatched,
      wechatDraftMatched: synced.wechatDraftMatched,
      wechatPublishedMatched: synced.wechatPublishedMatched,
      warnings,
      ...payload,
    })
  } catch (error: unknown) {
    logger.error("EDITORIAL_CALENDAR", "同步已推送文章到日历失败", {
      userId,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "同步已推送文章失败，请稍后重试" })
  }
})

router.put("/:articleId", (req, res) => {
  const articleId = String(req.params.articleId || "").trim()
  if (!articleId || articleId.length > 160 || /[/\\\0]/.test(articleId) || articleId.includes("..")) {
    res.status(400).json({ error: "文章标识不正确" })
    return
  }

  const parsed = upsertScheduleSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "排期参数不正确" })
    return
  }

  try {
    const userId = req.user.id
    const map = loadEditorialScheduleMap(userId)
    const item: EditorialScheduleItem = {
      articleId,
      scheduledDate: parsed.data.scheduledDate,
      status: parsed.data.status,
      platforms: [...new Set(parsed.data.platforms)],
      note: parsed.data.note,
      updatedAt: new Date().toISOString(),
    }
    map[articleId] = item
    saveEditorialScheduleMap(userId, map)
    res.json(item)
  } catch (error: unknown) {
    logger.error("EDITORIAL_CALENDAR", "保存文章排期失败", {
      userId: req.user.id,
      articleId,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "保存排期失败，请稍后重试" })
  }
})

router.delete("/:articleId", (req, res) => {
  const articleId = String(req.params.articleId || "").trim()
  if (!articleId) {
    res.status(400).json({ error: "缺少文章标识" })
    return
  }
  try {
    const userId = req.user.id
    const map = loadEditorialScheduleMap(userId)
    delete map[articleId]
    saveEditorialScheduleMap(userId, map)
    res.json({ success: true })
  } catch (error: unknown) {
    logger.error("EDITORIAL_CALENDAR", "移除文章排期失败", {
      userId: req.user.id,
      articleId,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "移除排期失败" })
  }
})

export default router
