import { getSetting, isUserEligibleForBackgroundTasks, setSetting } from "./db.ts"
import { logger } from "./logger.ts"
import { resolveEffectiveAIConfig } from "./aiPlatformConfig.ts"
import { hasArticleApiKey } from "./utils/providerKeys.ts"
import { createArticleModel } from "./utils/index.ts"
import { retrieveRelevant } from "./rag.ts"
import {
  getWechatAnalyticsSnapshots,
  getWechatAnalyticsState,
} from "./wechatAnalyticsStore.ts"
import { collectWechatAnalytics } from "./wechatAnalyticsCollector.ts"
import {
  getDecryptedWechatSessionCookies,
  listActiveWechatSessionUserIds,
} from "./wechatSessionStore.ts"
import { listRadarAutoDueUserIds, runRadarScanForUser } from "./radarService.ts"
import { rankWechatArticles } from "../shared/wechatAnalytics.ts"

const LOG_MODULE = "DASHBOARD-AGENT"
const SCHEDULER_TICK_MS = 10 * 60 * 1000 // 每 10 分钟检查一次看板自动同步与雷达自动巡航

export interface DashboardAutoRefreshConfig {
  enabled: boolean
  intervalHours: number
  autoAgentInsight: boolean
}

export interface DashboardAgentInsight {
  summary: string
  highlights: string[]
  opportunities: string[]
  ragConnections: Array<{ title: string; note: string }>
  nextTopics: Array<{ title: string; reason: string }>
  ragUsedCount: number
  agentModelUsed: boolean
  snapshotCollectedAt: string | null
  generatedAt: string
}

const DEFAULT_DASHBOARD_AUTO: DashboardAutoRefreshConfig = {
  enabled: true,
  intervalHours: 6,
  autoAgentInsight: true,
}

const ALLOWED_DASHBOARD_HOURS = new Set([1, 2, 3, 6, 12, 24])

const autoKey = (userId: string) => `wechat_analytics_auto:${userId}`
const insightKey = (userId: string) => `wechat_analytics_agent_insight:${userId}`

let schedulerTimer: ReturnType<typeof setInterval> | null = null
let schedulerRunning = false

export function getDashboardAutoConfig(userId: string): DashboardAutoRefreshConfig {
  const raw = getSetting(autoKey(userId))
  if (!raw || typeof raw !== "object") return { ...DEFAULT_DASHBOARD_AUTO }
  const obj = raw as Partial<DashboardAutoRefreshConfig>
  const hours = Number(obj.intervalHours)
  return {
    enabled: obj.enabled !== false,
    intervalHours: ALLOWED_DASHBOARD_HOURS.has(hours) ? hours : DEFAULT_DASHBOARD_AUTO.intervalHours,
    autoAgentInsight: obj.autoAgentInsight !== false,
  }
}

export function saveDashboardAutoConfig(
  userId: string,
  patch: Partial<DashboardAutoRefreshConfig>,
): DashboardAutoRefreshConfig {
  const current = getDashboardAutoConfig(userId)
  const hours = patch.intervalHours !== undefined ? Number(patch.intervalHours) : current.intervalHours
  const next: DashboardAutoRefreshConfig = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    intervalHours: ALLOWED_DASHBOARD_HOURS.has(hours) ? hours : current.intervalHours,
    autoAgentInsight: typeof patch.autoAgentInsight === "boolean" ? patch.autoAgentInsight : current.autoAgentInsight,
  }
  setSetting(autoKey(userId), next)
  return next
}

export function getCachedDashboardAgentInsight(userId: string): DashboardAgentInsight | null {
  const raw = getSetting(insightKey(userId))
  if (!raw || typeof raw !== "object") return null
  const obj = raw as Partial<DashboardAgentInsight>
  if (typeof obj.summary !== "string" || !obj.summary.trim()) return null
  return {
    summary: obj.summary,
    highlights: Array.isArray(obj.highlights) ? obj.highlights.map(String) : [],
    opportunities: Array.isArray(obj.opportunities) ? obj.opportunities.map(String) : [],
    ragConnections: Array.isArray(obj.ragConnections) ? obj.ragConnections : [],
    nextTopics: Array.isArray(obj.nextTopics) ? obj.nextTopics : [],
    ragUsedCount: typeof obj.ragUsedCount === "number" ? obj.ragUsedCount : 0,
    agentModelUsed: Boolean(obj.agentModelUsed),
    snapshotCollectedAt: typeof obj.snapshotCollectedAt === "string" ? obj.snapshotCollectedAt : null,
    generatedAt: typeof obj.generatedAt === "string" ? obj.generatedAt : new Date().toISOString(),
  }
}

export async function generateDashboardAgentInsight(params: {
  userId: string
  role: string
  aiConfig?: Record<string, unknown>
}): Promise<DashboardAgentInsight> {
  const { userId, role, aiConfig } = params
  const snapshots = getWechatAnalyticsSnapshots(userId)
  const latest = snapshots[0]
  const now = new Date().toISOString()

  if (!latest) {
    return {
      summary: "尚未同步公众号数据，连接微信后台后 Dashy Agent 将自动结合 RAG 知识库给出增长诊断。",
      highlights: [],
      opportunities: ["前往「账号与资产」扫码连接微信公众号，启用自动保活与定时数据同步"],
      ragConnections: [],
      nextTopics: [],
      ragUsedCount: 0,
      agentModelUsed: false,
      snapshotCollectedAt: null,
      generatedAt: now,
    }
  }

  const ranked = rankWechatArticles(latest)
  const topArticles = ranked.slice(0, 5)
  const totalReads = latest.dashboard.daily.reduce((s, d) => s + d.readers, 0)
  const totalShares = latest.dashboard.daily.reduce((s, d) => s + d.sharers, 0)
  const totalCollects = latest.dashboard.daily.reduce((s, d) => s + d.collectors, 0)
  const shareRate = totalReads > 0 ? ((totalShares / totalReads) * 100).toFixed(2) : "0"
  const topSource = latest.trafficSources.slice().sort((a, b) => b.percent - a.percent)[0]

  const cfg = resolveEffectiveAIConfig({ role, userId, requestConfig: aiConfig })

  // RAG 检索：用头部高阅读文章标题去知识库捞取相关历史稿件与素材
  let ragHits: Array<{ title: string; snippet: string; score: number }> = []
  const ragQuery = topArticles.map(a => a.title).join(" ").slice(0, 260)
  if (ragQuery) {
    try {
      const retrieved = await retrieveRelevant(ragQuery, {
        topK: 4,
        aiConfig: cfg,
        userId,
        scoreThreshold: 0.3,
      })
      ragHits = retrieved.map(hit => ({
        title: hit.articleTitle || hit.articleId || "知识库文档",
        snippet: hit.content.replace(/\s+/g, " ").trim().slice(0, 120),
        score: Math.round(hit.score * 100) / 100,
      }))
    } catch (ragErr: unknown) {
      logger.warn(LOG_MODULE, "看板 RAG 检索降级跳过", {
        userId,
        error: ragErr instanceof Error ? ragErr.message : String(ragErr),
      })
    }
  }

  // 确定性兜底洞察
  const fallback: DashboardAgentInsight = {
    summary: `统计周期（${latest.period.start} 至 ${latest.period.end}）累计阅读 ${totalReads.toLocaleString()}、分享 ${totalShares.toLocaleString()}（分享率 ${shareRate}%）、收藏 ${totalCollects.toLocaleString()}${latest.fans ? `，总粉丝 ${latest.fans.totalFans.toLocaleString()}（净增 ${latest.fans.netFans >= 0 ? "+" : ""}${latest.fans.netFans}）` : ""}。`,
    highlights: [
      topArticles[0] ? `头部文章《${topArticles[0].title}》表现突出，期间阅读 ${topArticles[0].reads.toLocaleString()} 人。` : "已同步历史文章阅读表现。",
      topSource ? `主要流量来源为「${topSource.name}」，占比 ${topSource.percent.toFixed(1)}%。` : "可继续积累多周期快照观察流量结构变化。",
    ],
    opportunities: [
      "围绕高阅读文章的细分追问延展系列内容，放大单篇势能。",
      ragHits.length > 0 ? `知识库中已命中 ${ragHits.length} 篇强相关素材，可直接复用做深度升级版。` : "将常用资料写入知识库并重建 RAG 索引，可让 Dashy 自动关联历史素材。",
    ],
    ragConnections: ragHits.slice(0, 3).map(h => ({
      title: h.title,
      note: `相关度 ${h.score}：${h.snippet}`,
    })),
    nextTopics: topArticles.slice(0, 2).map(a => ({
      title: `从《${a.title.slice(0, 18)}》延伸：读者最关心的实操拆解`,
      reason: `原篇期间阅读 ${a.reads.toLocaleString()} 人，具备明显读者兴趣基础。`,
    })),
    ragUsedCount: ragHits.length,
    agentModelUsed: false,
    snapshotCollectedAt: latest.collectedAt,
    generatedAt: now,
  }

  if (hasArticleApiKey(cfg)) {
    try {
      const { complete } = createArticleModel(cfg)
      const prompt = [
        "你是 Dashy（dsh）公众号增长分析 Agent。请根据以下真实后台数据与 RAG 知识库命中素材，输出务实、说人话的增长诊断和下一步选题建议。",
        `账号：${latest.accountName}，周期：${latest.period.start} ~ ${latest.period.end}`,
        `核心数据：阅读 ${totalReads}，分享 ${totalShares}（分享率 ${shareRate}%），收藏 ${totalCollects}`,
        latest.fans ? `粉丝数据：总数 ${latest.fans.totalFans}，新关注 ${latest.fans.newFans}，取关 ${latest.fans.unfollowFans}，净增 ${latest.fans.netFans}` : "",
        latest.interaction ? `互动数据：点赞 ${latest.interaction.likes}，在看 ${latest.interaction.wows}，留言 ${latest.interaction.comments}，消息 ${latest.interaction.messages}` : "",
        latest.trafficSources.length > 0 ? `流量来源：${latest.trafficSources.map(s => `${s.name} ${s.percent}%`).join(" / ")}` : "",
        `头部文章：\n${topArticles.map((a, i) => `${i + 1}. 《${a.title}》 阅读 ${a.reads}（占比 ${a.shareOfReads}%）`).join("\n")}`,
        ragHits.length > 0 ? `RAG 知识库相关历史素材：\n${ragHits.map((h, i) => `${i + 1}. 《${h.title}》：${h.snippet}`).join("\n")}` : "",
        "",
        "请严格返回纯 JSON 对象（不要 Markdown 代码块），字段如下：",
        "- summary: 1-2 句核心数据结论（<=90字）",
        "- highlights: 字符串数组（2-3条亮点）",
        "- opportunities: 字符串数组（2-3条可落地改进动作）",
        "- ragConnections: 对象数组 [{ title, note }]（最多3条，说明知识库旧文/素材如何与当下爆款联动）",
        "- nextTopics: 对象数组 [{ title, reason }]（2-3条具体下期选题建议）",
      ].filter(Boolean).join("\n")

      const reply = await complete({
        messages: [{ role: "user", content: prompt }],
        temperature: 0.45,
        stream: false,
      })
      const rawText = String(reply.data.choices?.[0]?.message?.content || "")
      const match = rawText.match(/\{[\s\S]*\}/)
      if (match) {
        const parsed = JSON.parse(match[0]) as Record<string, unknown>
        const result: DashboardAgentInsight = {
          summary: typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : fallback.summary,
          highlights: Array.isArray(parsed.highlights) ? parsed.highlights.map(String).filter(Boolean).slice(0, 4) : fallback.highlights,
          opportunities: Array.isArray(parsed.opportunities) ? parsed.opportunities.map(String).filter(Boolean).slice(0, 4) : fallback.opportunities,
          ragConnections: Array.isArray(parsed.ragConnections)
            ? parsed.ragConnections
              .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
              .map(x => ({ title: String(x.title || ""), note: String(x.note || "") }))
              .filter(x => x.title && x.note)
              .slice(0, 3)
            : fallback.ragConnections,
          nextTopics: Array.isArray(parsed.nextTopics)
            ? parsed.nextTopics
              .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
              .map(x => ({ title: String(x.title || ""), reason: String(x.reason || "") }))
              .filter(x => x.title && x.reason)
              .slice(0, 3)
            : fallback.nextTopics,
          ragUsedCount: ragHits.length,
          agentModelUsed: true,
          snapshotCollectedAt: latest.collectedAt,
          generatedAt: now,
        }
        setSetting(insightKey(userId), result)
        return result
      }
    } catch (err: unknown) {
      logger.warn(LOG_MODULE, "Dashy Agent 看板洞察生成失败，已降级为规则摘要", {
        userId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  setSetting(insightKey(userId), fallback)
  return fallback
}

async function runDashboardSchedulerSweep(): Promise<void> {
  if (schedulerRunning) return
  schedulerRunning = true
  try {
    const nowMs = Date.now()

    // 1. 微信数据看板自动定时刷新 + 自动 Dashy Agent 洞察
    const activeWechatUsers = listActiveWechatSessionUserIds()
    for (const userId of activeWechatUsers) {
      const eligibility = isUserEligibleForBackgroundTasks(userId)
      if (!eligibility.eligible) {
        logger.debug(LOG_MODULE, "跳过非活跃/已禁用用户的看板定时刷新", { userId, reason: eligibility.reason })
        continue
      }
      const cfg = getDashboardAutoConfig(userId)
      if (!cfg.enabled) continue
      const state = getWechatAnalyticsState(userId)
      if (state.status === "collecting") continue
      const lastMs = state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : 0
      const intervalMs = cfg.intervalHours * 3600 * 1000
      if (Number.isFinite(lastMs) && nowMs - lastMs < intervalMs) continue

      const cookies = getDecryptedWechatSessionCookies(userId)
      if (!cookies || cookies.length === 0) continue
      try {
        await collectWechatAnalytics(userId, cookies, { persistRefreshedSession: true })
        if (cfg.autoAgentInsight) {
          await generateDashboardAgentInsight({ userId, role: eligibility.role || "user" })
        }
        logger.info(LOG_MODULE, "看板后台定时同步完成", { userId })
      } catch (err: unknown) {
        logger.warn(LOG_MODULE, "看板后台定时同步失败", {
          userId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    // 2. 选题雷达自动抓取 + Dashy Agent (RAG) 自动分析
    const dueRadarUsers = listRadarAutoDueUserIds(nowMs)
    for (const userId of dueRadarUsers) {
      const eligibility = isUserEligibleForBackgroundTasks(userId)
      if (!eligibility.eligible) {
        logger.debug(LOG_MODULE, "跳过非活跃/已禁用用户的选题雷达自动巡航", { userId, reason: eligibility.reason })
        continue
      }
      try {
        await runRadarScanForUser({ userId, role: eligibility.role || "user", useAgent: true })
        logger.info(LOG_MODULE, "选题雷达自动抓取与 Agent 分析完成", { userId })
      } catch (err: unknown) {
        logger.warn(LOG_MODULE, "选题雷达自动巡航失败", {
          userId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
  } catch (error: unknown) {
    logger.warn(LOG_MODULE, "看板与雷达定时调度异常", {
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    schedulerRunning = false
  }
}

export function startDashboardAutoRefreshWorker(): void {
  if (schedulerTimer) return
  if (process.env.DASHBOARD_SCHEDULER_DISABLED === "1" || process.env.NODE_ENV === "test") return
  schedulerTimer = setInterval(() => {
    void runDashboardSchedulerSweep()
  }, SCHEDULER_TICK_MS)
  schedulerTimer.unref()
  logger.info(LOG_MODULE, "看板定时刷新与雷达自动 Agent 引擎已启动", {
    tickMinutes: SCHEDULER_TICK_MS / 60_000,
  })
}
