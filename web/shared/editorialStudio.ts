/**
 * 编辑部排期日历（Editorial Calendar）与文章转音频导读 / 双人播客工坊共享模型与纯逻辑
 */

export type EditorialScheduleStatus = "idea" | "drafting" | "ready" | "published"
export type EditorialSchedulePlatform = "wechat" | "toutiao" | "xiaohongshu"

export interface EditorialScheduleItem {
  articleId: string
  scheduledDate: string // YYYY-MM-DD
  status: EditorialScheduleStatus
  platforms: EditorialSchedulePlatform[]
  note: string
  updatedAt: string
}

export interface EditorialCalendarArticle {
  id: string
  title: string
  wordCount: number
  h2Count: number
  updatedAt: string
  schedule: EditorialScheduleItem | null
}

export const SCHEDULE_STATUS_META: Record<
  EditorialScheduleStatus,
  { label: string; shortLabel: string; tone: "neutral" | "amber" | "emerald" | "ink" }
> = {
  idea: { label: "选题筹备", shortLabel: "选题", tone: "neutral" },
  drafting: { label: "写作打磨", shortLabel: "撰写中", tone: "amber" },
  ready: { label: "待推送发布", shortLabel: "待推送", tone: "emerald" },
  published: { label: "已发布归档", shortLabel: "已发布", tone: "ink" },
}

export const SCHEDULE_PLATFORM_LABELS: Record<EditorialSchedulePlatform, string> = {
  wechat: "公众号",
  toutiao: "头条",
  xiaohongshu: "小红书",
}

export interface CalendarDayCell {
  date: string // YYYY-MM-DD
  dayOfMonth: number
  inCurrentMonth: boolean
  isToday: boolean
}

export function formatIsoDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

/** 生成 6×7 = 42 天月视图网格（周一起始，贴合中文编辑部习惯） */
export function buildMonthGrid(year: number, monthIndex: number, todayIso = formatIsoDate(new Date())): CalendarDayCell[] {
  const firstOfMonth = new Date(year, monthIndex, 1)
  const weekday = (firstOfMonth.getDay() + 6) % 7 // Mon=0 .. Sun=6
  const start = new Date(year, monthIndex, 1 - weekday)
  const cells: CalendarDayCell[] = []

  for (let i = 0; i < 42; i += 1) {
    const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    const iso = formatIsoDate(cur)
    cells.push({
      date: iso,
      dayOfMonth: cur.getDate(),
      inCurrentMonth: cur.getMonth() === monthIndex,
      isToday: iso === todayIso,
    })
  }
  return cells
}

/** 生成以指定日期所在周一为起点的 7 天周视图 */
export function buildWeekGrid(anchorIso: string, todayIso = formatIsoDate(new Date())): CalendarDayCell[] {
  const [y, m, d] = anchorIso.split("-").map(Number)
  const base = Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)
    ? new Date(y, m - 1, d)
    : new Date()
  const weekday = (base.getDay() + 6) % 7
  const monday = new Date(base.getFullYear(), base.getMonth(), base.getDate() - weekday)
  const cells: CalendarDayCell[] = []

  for (let i = 0; i < 7; i += 1) {
    const cur = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
    const iso = formatIsoDate(cur)
    cells.push({
      date: iso,
      dayOfMonth: cur.getDate(),
      inCurrentMonth: cur.getMonth() === base.getMonth(),
      isToday: iso === todayIso,
    })
  }
  return cells
}

// ── 文章转音频导读 / 双人播客共享结构与确定性脚本生成器 ──────────────────────────

export type PodcastMode = "guide" | "podcast"
export type PodcastVoice = "stella" | "tide"

export interface PodcastTurn {
  id: string
  speaker: "host" | "guest"
  speakerName: string
  voice: PodcastVoice
  text: string
}

export interface PodcastScriptResult {
  mode: PodcastMode
  title: string
  estimatedSeconds: number
  turns: PodcastTurn[]
  usedAI: boolean
}

function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, "")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^>\s*\[![A-Z]+\]\s*/gim, "")
    .replace(/^>\s*/gm, "")
    .replace(/==([^=\n]+)==/g, "$1")
    .replace(/[*_`~#]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

export function estimateSpeechSeconds(turns: ReadonlyArray<{ text: string }>): number {
  const totalChars = turns.reduce((sum, t) => sum + t.text.replace(/\s+/g, "").length, 0)
  // 中文自然播报约 3.8 字/秒 + 每轮自然停顿 0.5 秒
  return Math.max(10, Math.round(totalChars / 3.8 + turns.length * 0.5))
}

/** 从文章提取核心章节与金句，确定性生成 60 秒单人音频导读或双人对谈播客脚本（无 AI Key 兜底） */
export function buildDeterministicPodcastScript(input: {
  title: string
  content: string
  mode: PodcastMode
}): PodcastScriptResult {
  const cleanTitle = (input.title || "").trim() || "本期深度专栏"
  const raw = (input.content || "").replace(/\r\n/g, "\n")
  const sections = raw
    .split(/^##\s+/m)
    .slice(1)
    .map(chunk => {
      const lines = chunk.split("\n")
      const heading = stripMarkdownForSpeech(lines[0] || "").replace(/^\d{1,2}\s+/, "")
      const body = stripMarkdownForSpeech(lines.slice(1).join("\n")).slice(0, 120)
      return { heading, body }
    })
    .filter(s => s.heading)

  const paragraphs = raw
    .replace(/```[\s\S]*?```/g, "")
    .split(/\n{2,}/)
    .map(p => stripMarkdownForSpeech(p))
    .filter(p => p.length >= 16)

  const introPoint = paragraphs[0]?.slice(0, 90) || `今天我们用一分钟梳理《${cleanTitle}》最值得带走的判断。`
  const closingPoint = paragraphs[paragraphs.length - 1]?.slice(0, 85) || "读完这篇文章，建议挑一个最顺手的动作今天就试起来。"

  if (input.mode === "guide") {
    const turns: PodcastTurn[] = [
      {
        id: "guide-1",
        speaker: "host",
        speakerName: "专栏导读 · 林晚",
        voice: "stella",
        text: `欢迎收听本期文章音频导读。今天带你快速听完《${cleanTitle}》。${introPoint}`,
      },
    ]

    if (sections.length > 0) {
      sections.slice(0, 3).forEach((sec, idx) => {
        turns.push({
          id: `guide-${idx + 2}`,
          speaker: "host",
          speakerName: "专栏导读 · 林晚",
          voice: "stella",
          text: `第${idx + 1}个关键点是「${sec.heading}」。${sec.body || "正文里给出了非常具体的拆解和对照建议。"}`,
        })
      })
    } else if (paragraphs[1]) {
      turns.push({
        id: "guide-2",
        speaker: "host",
        speakerName: "专栏导读 · 林晚",
        voice: "stella",
        text: paragraphs[1].slice(0, 110),
      })
    }

    turns.push({
      id: "guide-end",
      speaker: "host",
      speakerName: "专栏导读 · 林晚",
      voice: "stella",
      text: `最后留一句总结：${closingPoint}。完整图文数据与细节请继续向下滑阅读。`,
    })

    return {
      mode: "guide",
      title: `${cleanTitle} · 音频导读`,
      estimatedSeconds: estimateSpeechSeconds(turns),
      turns,
      usedAI: false,
    }
  }

  // 双人对谈播客：林晚 (stella) + 周明 (tide)
  const turns: PodcastTurn[] = [
    {
      id: "pod-1",
      speaker: "host",
      speakerName: "主播 · 林晚",
      voice: "stella",
      text: `哈喽大家好，欢迎来到本期对谈播客。今天我们聊一篇特别有意思的文章，叫《${cleanTitle}》。周明，你读完第一感觉是什么？`,
    },
    {
      id: "pod-2",
      speaker: "guest",
      speakerName: "主笔 · 周明",
      voice: "tide",
      text: `最戳我的一点其实是开头讲到的核心观察：${introPoint} 很多人平时每天都在做，但很少停下来拆开看。`,
    },
  ]

  const topics = sections.slice(0, 3)
  if (topics.length > 0) {
    topics.forEach((sec, idx) => {
      turns.push({
        id: `pod-q-${idx + 1}`,
        speaker: "host",
        speakerName: "主播 · 林晚",
        voice: "stella",
        text: `文章里专门有一节提到「${sec.heading}」，这一块对普通读者来说具体该怎么理解？`,
      })
      turns.push({
        id: `pod-a-${idx + 1}`,
        speaker: "guest",
        speakerName: "主笔 · 周明",
        voice: "tide",
        text: sec.body
          ? `作者拆得很接地气：${sec.body} 换句话说，别追求一步到位，先把最影响体验的那一步改对。`
          : `核心就是抓住「${sec.heading}」里的最小可行动作，避免陷入宏大但落不了地的计划。`,
      })
    })
  } else {
    turns.push(
      {
        id: "pod-q-1",
        speaker: "host",
        speakerName: "主播 · 林晚",
        voice: "stella",
        text: "如果听众现在只有三分钟，这篇文章最值得马上落地的一个动作是什么？",
      },
      {
        id: "pod-a-1",
        speaker: "guest",
        speakerName: "主笔 · 周明",
        voice: "tide",
        text: paragraphs[1]?.slice(0, 120) || "先对照文章里的核心清单做一次自检，把最耗时但低效的环节先减掉。",
      },
    )
  }

  turns.push({
    id: "pod-end",
    speaker: "host",
    speakerName: "主播 · 林晚",
    voice: "stella",
    text: `说得太透彻了。${closingPoint}。感谢收听本期对谈，如果你有自己的实操体验，欢迎在文章评论区和我们继续聊。`,
  })

  return {
    mode: "podcast",
    title: `${cleanTitle} · 双人播客对谈`,
    estimatedSeconds: estimateSpeechSeconds(turns),
    turns,
    usedAI: false,
  }
}
