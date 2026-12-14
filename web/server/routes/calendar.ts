import { Router } from "express"
import { z } from "zod"
import { authMiddleware } from "../authMiddleware.ts"
import { listUserArticleDigests } from "../articleStorage.ts"
import { getSetting, setSetting } from "../db.ts"
import { logger } from "../logger.ts"
import type {
  EditorialCalendarArticle,
  EditorialScheduleItem,
} from "../../shared/editorialStudio.ts"

const router = Router()
router.use(authMiddleware)

const calendarKey = (userId: string) => `editorial_calendar:${userId}`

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

function loadScheduleMap(userId: string): Record<string, EditorialScheduleItem> {
  const raw = getSetting(calendarKey(userId))
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  return raw as Record<string, EditorialScheduleItem>
}

function saveScheduleMap(userId: string, map: Record<string, EditorialScheduleItem>): void {
  setSetting(calendarKey(userId), map)
}

router.get("/", (req, res) => {
  try {
    const userId = req.user.id
    const scheduleMap = loadScheduleMap(userId)
    const digests = listUserArticleDigests(userId)

    const articles: EditorialCalendarArticle[] = digests.map(art => ({
      id: art.id,
      title: art.title,
      wordCount: art.wordCount,
      h2Count: art.h2Count,
      updatedAt: art.updatedAt,
      schedule: scheduleMap[art.id] || null,
    }))

    res.json({
      articles,
      schedules: Object.values(scheduleMap),
    })
  } catch (error: unknown) {
    logger.error("EDITORIAL_CALENDAR", "读取编辑部日历失败", {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "读取编辑部排期日历失败" })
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
    const map = loadScheduleMap(userId)
    const item: EditorialScheduleItem = {
      articleId,
      scheduledDate: parsed.data.scheduledDate,
      status: parsed.data.status,
      platforms: [...new Set(parsed.data.platforms)],
      note: parsed.data.note,
      updatedAt: new Date().toISOString(),
    }
    map[articleId] = item
    saveScheduleMap(userId, map)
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
    const map = loadScheduleMap(userId)
    delete map[articleId]
    saveScheduleMap(userId, map)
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
