import { Router } from "express"
import { authMiddleware } from "../authMiddleware.ts"
import { collectWechatAnalytics } from "../wechatAnalyticsCollector.ts"
import {
  getWechatAnalyticsSnapshots,
  getWechatAnalyticsState,
  saveWechatAnalyticsSnapshot,
} from "../wechatAnalyticsStore.ts"
import { listUserArticleDigests } from "../articleStorage.ts"
import { getSetting, setSetting } from "../db.ts"
import { logger } from "../logger.ts"
import { normalizeCreatorWritingProfile } from "../../shared/contentProduction.ts"
import { distillWinningRules, mergeDistilledRulesIntoProfile } from "../../shared/growthEngine.ts"
import { wechatAnalyticsSchema } from "../../shared/wechatAnalytics.ts"
import { parseWechatCookieJson } from "../utils/platformCookies.ts"
import { getDecryptedWechatSessionCookies } from "../wechatSessionStore.ts"
import {
  generateDashboardAgentInsight,
  getCachedDashboardAgentInsight,
  getDashboardAutoConfig,
  saveDashboardAutoConfig,
} from "../dashboardAgentService.ts"

const router = Router()
router.use(authMiddleware)
router.get("/", (req, res) => {
  res.json({
    snapshots: getWechatAnalyticsSnapshots(req.user.id),
    state: getWechatAnalyticsState(req.user.id),
    autoConfig: getDashboardAutoConfig(req.user.id),
    agentInsight: getCachedDashboardAgentInsight(req.user.id),
  })
})

router.get("/auto-config", (req, res) => {
  res.json(getDashboardAutoConfig(req.user.id))
})

router.put("/auto-config", (req, res) => {
  const enabled = typeof req.body?.enabled === "boolean" ? req.body.enabled : undefined
  const intervalHours = req.body?.intervalHours !== undefined ? Number(req.body.intervalHours) : undefined
  const autoAgentInsight = typeof req.body?.autoAgentInsight === "boolean" ? req.body.autoAgentInsight : undefined
  const saved = saveDashboardAutoConfig(req.user.id, { enabled, intervalHours, autoAgentInsight })
  res.json(saved)
})

router.post("/agent-insight", async (req, res) => {
  try {
    const insight = await generateDashboardAgentInsight({
      userId: req.user.id,
      role: req.user.role,
      aiConfig: req.body?.aiConfig,
    })
    res.json(insight)
  } catch (error: unknown) {
    logger.error("WECHAT_ANALYTICS", "生成 Dashy Agent 看板洞察失败", {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "生成数据洞察失败，请稍后重试" })
  }
})

router.post("/", (req, res) => {
  const parsed = wechatAnalyticsSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "数据快照格式不正确" })
    return
  }
  try {
    res.json(saveWechatAnalyticsSnapshot(req.user.id, parsed.data))
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "快照保存失败，请检查关联稿件" })
  }
})

router.post("/collect", async (req, res) => {
  const hasExplicitCookies = req.body?.cookies !== undefined && req.body?.cookies !== null
  let cookies
  let usingHostedSession = false
  if (hasExplicitCookies) {
    try {
      cookies = parseWechatCookieJson(req.body.cookies)
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Cookie JSON 格式不正确" })
      return
    }
  } else {
    const hosted = getDecryptedWechatSessionCookies(req.user.id)
    if (!hosted || hosted.length === 0) {
      res.status(400).json({ error: "尚未连接微信后台会话，请前往账号页微信扫码连接" })
      return
    }
    cookies = hosted
    usingHostedSession = true
  }
  try {
    const snapshot = await collectWechatAnalytics(req.user.id, cookies, {
      persistRefreshedSession: usingHostedSession,
    })
    const autoCfg = getDashboardAutoConfig(req.user.id)
    let agentInsight = getCachedDashboardAgentInsight(req.user.id)
    if (autoCfg.autoAgentInsight) {
      agentInsight = await generateDashboardAgentInsight({
        userId: req.user.id,
        role: req.user.role,
        aiConfig: req.body?.aiConfig,
      }).catch(() => agentInsight)
    }
    res.json({
      snapshot,
      state: getWechatAnalyticsState(req.user.id),
      agentInsight,
    })
  } catch (error) {
    res.status(503).json({
      error: error instanceof Error ? error.message : "微信数据采集失败",
      state: getWechatAnalyticsState(req.user.id),
    })
  }
})

/**
 * POST /api/wechat-analytics/distill-rules
 * 分析 Top 20% 爆文/代表稿件共同基因，可选一键写回账号「写作资产」（creator_writing_profile）。
 */
router.post("/distill-rules", (req, res) => {
  try {
    const userId = req.user.id
    const applyToProfile = req.body?.applyToProfile === true
    const snapshots = getWechatAnalyticsSnapshots(userId)
    const localArticles = listUserArticleDigests(userId)
    const result = distillWinningRules(snapshots, localArticles)

    if (applyToProfile) {
      const key = `creator_writing_profile:${userId}`
      const currentProfile = normalizeCreatorWritingProfile(getSetting(key))
      const merged = mergeDistilledRulesIntoProfile(currentProfile, result)
      setSetting(key, merged)
      result.appliedToProfile = true
      logger.info("WECHAT_ANALYTICS", "高转化写作规则已写回账号写作档案", {
        userId,
        sampleSize: result.sampleSize,
        ruleCount: result.rules.length,
      })
    }

    res.json(result)
  } catch (error: unknown) {
    logger.error("WECHAT_ANALYTICS", "提炼高转化写作规则失败", {
      userId: req.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    res.status(500).json({ error: "提炼高转化规则失败，请稍后重试" })
  }
})

export default router
