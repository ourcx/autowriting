/**
 * 写作链路上下文预算与证据浓缩模块
 *
 * 目标：将单篇写作上下文从历史 280k–300k tokens 收敛至 ~30k–60k tokens，
 * 同时保持核心事实、数字、直接引语和作者真实语感不失真。
 */

import type { ModelCapabilities } from "../../shared/modelCapabilities.ts"

export interface WritingContextBudget {
  /** 单篇历史风格参考文章最大保留字符数（抽取开头 + 中段 + 收尾） */
  maxStyleExampleChars: number
  /** 所有历史参考文章合计最大字符数 */
  maxStyleExamplesTotal: number
  /** 调研决策循环中单个已读网页的最大预览字符数（避免 6–18 轮反复粘贴全页） */
  maxDecisionEvidencePerSource: number
  /** 调研决策循环中已读素材的最大预览字符数 */
  maxDecisionMaterialsChars: number
  /** 终稿写作提示中单篇网页正文的最大保留字符数 */
  maxFinalEvidencePerSource: number
  /** 终稿写作提示中所有网页正文合计最大字符数 */
  maxFinalEvidenceTotal: number
  /** 事实核查阶段最大上下文字符数（仅保留任务 + 素材 + 已读网页 + 提纲） */
  maxFactCheckContextChars: number
}

export const DEFAULT_WRITING_BUDGET: WritingContextBudget = {
  maxStyleExampleChars: 1100,
  maxStyleExamplesTotal: 2800,
  maxDecisionEvidencePerSource: 2400,
  maxDecisionMaterialsChars: 8000,
  maxFinalEvidencePerSource: 6000,
  maxFinalEvidenceTotal: 14000,
  maxFactCheckContextChars: 16000,
}

/**
 * 1M 上下文前沿模型（如 DeepSeek V4.1-Flash-1214 / Gemini 2.5+ / GPT-5）专用预算：
 * 在保持长文细节的同时主动控制成稿期外部网页总字数，避免注意力稀释导致文章发散、套话增多。
 */
export const FRONTIER_1M_WRITING_BUDGET: WritingContextBudget = {
  maxStyleExampleChars: 1400,
  maxStyleExamplesTotal: 3600,
  maxDecisionEvidencePerSource: 3600,
  maxDecisionMaterialsChars: 12000,
  maxFinalEvidencePerSource: 9000,
  maxFinalEvidenceTotal: 22000,
  maxFactCheckContextChars: 24000,
}

export function resolveWritingBudget(capabilities?: ModelCapabilities): WritingContextBudget {
  if (capabilities && capabilities.contextWindowTokens >= 500_000) {
    return FRONTIER_1M_WRITING_BUDGET
  }
  return DEFAULT_WRITING_BUDGET
}

export interface StyleExampleInput {
  id: string
  title: string
  excerpt: string
}

/** 估算中英文混排文本的大致 Token 数（中文约 1.5 字/token，英文约 4 字符/token） */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length
  const rest = text.length - cjk
  return Math.ceil(cjk / 1.45 + rest / 3.8)
}

/**
 * 保留文本的头部、中段和尾部高信号片段，避免多轮决策循环里把几万字网页反复粘贴。
 */
export function compactTextWindow(text: string, maxChars: number): string {
  const normalized = text.trim()
  if (maxChars <= 0 || normalized.length <= maxChars) return normalized
  if (maxChars < 300) return normalized.slice(0, maxChars)
  const headSize = Math.floor(maxChars * 0.52)
  const midSize = Math.floor(maxChars * 0.24)
  const tailSize = maxChars - headSize - midSize
  const midStart = Math.max(headSize, Math.floor((normalized.length - midSize) / 2))
  const head = normalized.slice(0, headSize).trimEnd()
  const mid = normalized.slice(midStart, midStart + midSize).trim()
  const tail = normalized.slice(normalized.length - tailSize).trimStart()
  return `${head}\n\n[…中间略去 ${normalized.length - maxChars} 字，如需细节可用 find_in_page 定位…]\n\n${mid}\n\n[…后段摘录…]\n\n${tail}`
}

/**
 * 把作者历史文章提炼为「风格 DNA 切片」：
 * 只保留每篇的开头落笔、最有辨识度的中段节拍和结尾收束，避免整篇几千字旧文污染本篇事实和吃光上下文。
 */
export function condenseStyleExamples(
  examples: readonly StyleExampleInput[],
  maxPerExample = DEFAULT_WRITING_BUDGET.maxStyleExampleChars,
  maxTotal = DEFAULT_WRITING_BUDGET.maxStyleExamplesTotal,
): StyleExampleInput[] {
  if (!examples.length) return []
  const result: StyleExampleInput[] = []
  let used = 0
  for (const item of examples) {
    const remaining = maxTotal - used
    if (remaining < 240) break
    const cap = Math.min(maxPerExample, remaining)
    const raw = item.excerpt.trim()
    let slice: string
    if (raw.length <= cap) {
      slice = raw
    } else {
      const paragraphs = raw.split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
      if (paragraphs.length >= 4) {
        const opening = paragraphs.slice(0, 2).join("\n\n")
        const middle = paragraphs[Math.floor(paragraphs.length / 2)] || ""
        const ending = paragraphs[paragraphs.length - 1] || ""
        const combined = [opening, middle, ending].filter(Boolean).join("\n\n……\n\n")
        slice = combined.length <= cap ? combined : compactTextWindow(combined, cap)
      } else {
        slice = compactTextWindow(raw, cap)
      }
    }
    used += slice.length
    result.push({ id: item.id, title: item.title, excerpt: slice })
  }
  return result
}

function extractRelevanceTerms(queryHint?: string): string[] {
  if (!queryHint) return []
  const matches = queryHint.match(/[\u4e00-\u9fff]{2,8}|[A-Za-z0-9][A-Za-z0-9._-]{1,24}/g) || []
  const stop = new Set(["文章", "深度", "评论", "观察", "分析", "写作", "任务", "素材", "可以", "如何", "什么", "为什么", "我们", "一个", "以及", "关于"])
  const unique: string[] = []
  for (const term of matches) {
    const clean = term.toLowerCase()
    if (stop.has(clean) || unique.includes(clean)) continue
    unique.push(clean)
    if (unique.length >= 16) break
  }
  return unique
}

function scoreParagraphSignal(paragraph: string, terms: readonly string[]): number {
  const lower = paragraph.toLowerCase()
  let score = 0
  for (const term of terms) {
    if (lower.includes(term)) score += 3
  }
  if (/\d+(?:\.\d+)?%|\d{4}年|\d+(?:万|亿|元|美元|小时|倍|台|家|人)/.test(paragraph)) score += 2
  if (/[“「『][^”」』]{4,}[”」』]/.test(paragraph)) score += 2
  if (paragraph.length >= 40 && paragraph.length <= 420) score += 1
  return score
}

/**
 * 裁剪网页正文集合，使每篇及总量都在预算内。
 * 提供 queryHint 时优先保留开头段落 + 与任务最相关且含具体数据/引语的高信号段落（按原文顺序拼接），
 * 避免直接硬截断丢掉正文后半段的关键数据。
 */
export function budgetSourceText(text: string, maxChars: number, queryHint?: string): string {
  const normalized = text.trim()
  if (maxChars <= 0 || normalized.length <= maxChars) return normalized
  const paragraphs = normalized.split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
  const terms = extractRelevanceTerms(queryHint)
  if (paragraphs.length < 5 || !terms.length) {
    return `${normalized.slice(0, maxChars).trimEnd()}\n…（后文已按预算截断）`
  }

  const chosen = new Set<number>([0])
  let used = paragraphs[0].length
  if (paragraphs[1] && used + paragraphs[1].length + 2 <= maxChars * 0.45) {
    chosen.add(1)
    used += paragraphs[1].length + 2
  }

  const ranked = paragraphs
    .map((paragraph, index) => ({ index, paragraph, score: scoreParagraphSignal(paragraph, terms) }))
    .filter(item => !chosen.has(item.index))
    .sort((a, b) => b.score - a.score || a.index - b.index)

  for (const item of ranked) {
    const addition = item.paragraph.length + 2
    if (used + addition > maxChars) continue
    chosen.add(item.index)
    used += addition
    if (used >= maxChars * 0.92) break
  }

  const ordered = [...chosen].sort((a, b) => a - b)
  const pieces: string[] = []
  let prev = -1
  for (const idx of ordered) {
    if (prev >= 0 && idx > prev + 1) pieces.push("…")
    pieces.push(paragraphs[idx])
    prev = idx
  }
  const merged = pieces.join("\n\n").trim()
  return merged.length <= maxChars ? merged : `${merged.slice(0, maxChars).trimEnd()}\n…（后文已按预算截断）`
}

export interface TargetWebSourceInput {
  id: string
  title: string
  url: string
  publishedAt?: string
  scope?: "primary" | "background"
  text: string
}

export interface DistilledWebSupplement {
  id: string
  title: string
  url: string
  publishedAt?: string
  scope?: "primary" | "background"
  /** 仅包含命中写作目标的精选补充片段，而非整篇网页全文 */
  excerpt: string
  relevanceScore: number
}

export interface DistillWebSupplementsResult {
  kept: DistilledWebSupplement[]
  dropped: Array<{ id: string; title: string; reason: string }>
}

const REGION_GROUPS: readonly string[][] = [
  ["广东", "广州", "深圳", "佛山", "东莞", "珠海", "惠州", "中山", "江门", "湛江", "汕头", "肇庆", "潮州", "阳江", "粤", "湾区", "华南", "广大", "广工"],
  ["上海", "沪", "浦东", "复旦", "同济"],
  ["北京", "京", "海淀", "朝阳", "北大", "清华"],
  ["浙江", "杭州", "宁波", "温州", "浙大"],
  ["江苏", "南京", "苏州", "无锡", "常州"],
  ["四川", "成都", "重庆", "川大"],
  ["湖北", "武汉", "华科", "武大"],
  ["湖南", "长沙", "中南", "湖大"],
  ["陕西", "西安", "交大"],
  ["山东", "济南", "青岛"],
  ["福建", "福州", "厦门"],
  ["河南", "郑州"],
]

const TASK_BOILERPLATE_STOP = new Set([
  "写作任务要求", "基本信息", "文章主题", "目标字数", "发布平台", "微信公众号", "今日头条",
  "写作视角", "注意事项", "禁止第一人称", "明确立场", "评论区", "素材", "报告", "人话",
  "具体依据", "具体案例", "空话", "套话", "不确定", "阐述现实", "文章", "深度", "评论",
  "观察", "分析", "写作", "任务", "可以", "如何", "什么", "为什么", "我们", "一个", "以及", "关于",
  "不要", "不能", "没有", "这样", "这种", "自己", "目前", "还是", "或者", "因为", "所以", "就是",
])

function extractTargetAnchors(task: string, userMaterials: string): {
  topicTerms: string[]
  materialTerms: string[]
  targetRegions: Set<number>
} {
  // 优先抽文章主题，剔除“写作视角/注意事项”等模板指令，避免噪声词干扰打分
  const topicLine = task.match(/文章主题\*{0,2}\s*[：:]\s*([^\n]+)/)?.[1] || ""
  const cleanTask = topicLine || task.split(/##\s*(?:写作视角|注意事项)/)[0] || task.slice(0, 260)

  const extractTerms = (source: string, limit: number): string[] => {
    const rawChunks = source.match(/[\u4e00-\u9fff]+|[A-Za-z0-9][A-Za-z0-9._-]{1,20}/g) || []
    const out: string[] = []
    const pushTerm = (candidate: string) => {
      const term = candidate.trim().toLowerCase()
      if (term.length < 2 || TASK_BOILERPLATE_STOP.has(term) || out.includes(term)) return
      out.push(term)
    }
    for (const chunk of rawChunks) {
      if (out.length >= limit) break
      if (/^[A-Za-z0-9]/.test(chunk)) {
        pushTerm(chunk)
        continue
      }
      // 中文无空格分词：按常见虚词/疑问词切分，再对较长词组提取 2 字核心词，避免整句粘连导致无法命中
      const parts = chunk
        .split(/(?:怎么|如何|什么|为什么|哪些|还是|或者|以及|关于|适用对象为|的是|的人|的|了|和|与|及|在|是|有|不|吗|呢|把|被|给|对|从|到|去|来|找|签|认|看)/)
        .map(p => p.trim())
        .filter(p => p.length >= 2)
      for (const part of parts) {
        if (out.length >= limit) break
        if (part.length <= 4) {
          pushTerm(part)
        } else {
          // 保留前 4 字（如“广州大学”）并步进抽取 2 字词（如“寒假”“实习”“指南”）
          pushTerm(part.slice(0, 4))
          for (let i = 0; i <= part.length - 2 && out.length < limit; i += 2) {
            pushTerm(part.slice(i, i + 2))
          }
        }
      }
    }
    return out.slice(0, limit)
  }

  // 从用户素材的标题行和开头 500 字提取核心主体词
  const materialHeadings = userMaterials
    .split("\n")
    .filter(line => /^#{1,3}\s+/.test(line.trim()))
    .map(line => line.replace(/^#{1,3}\s+/, "").trim())
    .join(" ")
  const materialAnchorText = `${materialHeadings}\n${userMaterials.slice(0, 500)}`

  const topicTerms = extractTerms(cleanTask, 12)
  const materialTerms = extractTerms(materialAnchorText, 16).filter(t => !topicTerms.includes(t))

  const anchorCombined = `${cleanTask}\n${materialAnchorText}`
  const targetRegions = new Set<number>()
  REGION_GROUPS.forEach((keywords, idx) => {
    if (keywords.some(kw => anchorCombined.includes(kw))) {
      targetRegions.add(idx)
    }
  })

  return { topicTerms, materialTerms, targetRegions }
}

function detectRegions(text: string): Set<number> {
  const found = new Set<number>()
  REGION_GROUPS.forEach((keywords, idx) => {
    if (keywords.some(kw => text.includes(kw))) {
      found.add(idx)
    }
  })
  return found
}

/**
 * 围绕写作目标筛选并提炼外部网页补充要点：
 * - 联网搜索只作补充，绝不把整篇无关或泛泛而谈的网文全文喂给提纲/成稿 AI；
 * - 若网页聚焦冲突地域（例如目标在广州/广东，网页标题写上海/北京且未提及目标地域）或与目标核心词无关，直接淘汰；
 * - 对通过筛选的网页，只抽取最命中目标且含事实/数据的 2–3 条短片段作为补充。
 */
export function distillWebSupplementsForTarget(
  sources: readonly TargetWebSourceInput[],
  task: string,
  userMaterials: string,
  options: {
    maxPerSourceChars?: number
    maxTotalChars?: number
    maxSnippetsPerSource?: number
  } = {},
): DistillWebSupplementsResult {
  const maxPerSourceChars = options.maxPerSourceChars ?? 750
  const maxTotalChars = options.maxTotalChars ?? 2000
  const maxSnippetsPerSource = options.maxSnippetsPerSource ?? 3
  const { topicTerms, materialTerms, targetRegions } = extractTargetAnchors(task, userMaterials)
  const allTerms = [...topicTerms, ...materialTerms]

  const kept: DistilledWebSupplement[] = []
  const dropped: Array<{ id: string; title: string; reason: string }> = []

  const scoredSources: Array<{
    source: TargetWebSourceInput
    score: number
    snippets: string[]
  }> = []

  for (const source of sources) {
    const titleLower = source.title.toLowerCase()
    const headSample = source.text.slice(0, 2000)

    // 1. 地域/主体冲突检测：目标明确锚定特定地区（如广东/广州）时，标题聚焦外地且正文未提目标地区的网页直接淘汰
    if (targetRegions.size > 0) {
      const titleRegions = detectRegions(source.title)
      const bodyRegions = detectRegions(`${source.title}\n${headSample}`)
      const hitsTargetRegion = [...targetRegions].some(r => bodyRegions.has(r))
      const hasConflictingTitleRegion = [...titleRegions].some(r => !targetRegions.has(r))
      if (hasConflictingTitleRegion && !hitsTargetRegion) {
        dropped.push({ id: source.id, title: source.title, reason: "地域/主体与写作目标不符" })
        continue
      }
    }

    // 2. 段落级目标相关性抽提：只留真正命中目标词的片段，不整页转储
    const paragraphs = source.text
      .split(/\n{2,}/)
      .map(p => p.trim())
      .filter(p => p.length >= 20 && !/^!\[[^\]]*\]\([^)]+\)$/.test(p))

    const titleTopicHits = topicTerms.filter(t => titleLower.includes(t)).length
    const titleMaterialHits = materialTerms.filter(t => titleLower.includes(t)).length

    const rankedParas = paragraphs.map((paragraph, index) => {
      const lower = paragraph.toLowerCase()
      let topicHits = 0
      let materialHits = 0
      for (const term of topicTerms) {
        if (lower.includes(term)) topicHits += 1
      }
      for (const term of materialTerms) {
        if (lower.includes(term)) materialHits += 1
      }
      const hasFactSignal = /\d+(?:\.\d+)?%|\d{4}年|\d+(?:月|日|天|周|万|亿|元|人|所|项|个)/.test(paragraph)
      const hitsRegion = targetRegions.size > 0 && [...targetRegions].some(r => detectRegions(paragraph).has(r))
      const score = topicHits * 4 + materialHits * 2.5 + (hitsRegion ? 3 : 0) + (hasFactSignal ? 1.5 : 0)
      return { index, paragraph, score, anchorHits: topicHits + materialHits + (hitsRegion ? 1 : 0) }
    })
      .filter(item => item.anchorHits >= 1 && item.score >= 3)
      .sort((a, b) => b.score - a.score || a.index - b.index)

    const sourceScore = titleTopicHits * 5 + titleMaterialHits * 3 + (rankedParas[0]?.score ?? 0)
    if (rankedParas.length === 0 || (allTerms.length > 0 && sourceScore < 4)) {
      dropped.push({ id: source.id, title: source.title, reason: "未命中核心写作目标，已过滤" })
      continue
    }

    const chosen: Array<{ index: number; text: string }> = []
    let used = 0
    for (const item of rankedParas) {
      if (chosen.length >= maxSnippetsPerSource) break
      const trimmed = item.paragraph.length > 320 ? `${item.paragraph.slice(0, 320).trimEnd()}…` : item.paragraph
      if (used + trimmed.length > maxPerSourceChars && chosen.length > 0) continue
      chosen.push({ index: item.index, text: trimmed })
      used += trimmed.length + 2
    }
    chosen.sort((a, b) => a.index - b.index)
    scoredSources.push({
      source,
      score: sourceScore,
      snippets: chosen.map(c => c.text),
    })
  }

  scoredSources.sort((a, b) => Number(a.source.scope === "background") - Number(b.source.scope === "background") || b.score - a.score)

  let totalUsed = 0
  for (const entry of scoredSources) {
    const joined = entry.snippets.map(s => `- ${s}`).join("\n")
    if (totalUsed + joined.length > maxTotalChars && kept.length > 0) {
      dropped.push({ id: entry.source.id, title: entry.source.title, reason: "超出补充要点上限，已省略" })
      continue
    }
    kept.push({
      id: entry.source.id,
      title: entry.source.title,
      url: entry.source.url,
      publishedAt: entry.source.publishedAt,
      scope: entry.source.scope,
      excerpt: joined,
      relevanceScore: entry.score,
    })
    totalUsed += joined.length
  }

  return { kept, dropped }
}

/**
 * 为事实核查阶段构造精简上下文：
 * 剔除长期记忆、写作风格规则与旧文表达样本，只保留事实层（本篇任务、素材、母稿、已读网页、提纲），
 * 通常可减少 40%–65% 的事实核查输入 Token。
 */
export function buildFactCheckContext(writingContext: string, maxChars = DEFAULT_WRITING_BUDGET.maxFactCheckContextChars): string {
  const trimmed = writingContext.trim()
  if (!trimmed) return ""
  const skipHeadings = new Set([
    "# 底层长期记忆",
    "# 作者历史文章（仅参考表达）",
  ])
  // 每层内部也可能有 H1，例如旧文的标题、读者数据和作者画像。只在写作准备器的层边界切分。
  const sections = trimmed.split(/(?=^# (?:底层长期记忆|作者历史文章（仅参考表达）|本次提示词|汇总层|素材分类层：本次按需读取的文件|供改写的公众号母稿|联网补充参考（仅用于核实局部细节，禁止改变任务目标与素材主线）|网页搜索层：实际读到的公开网页|终端整理结果)\s*$)/m)
  const kept: string[] = []
  for (const section of sections) {
    const firstLine = section.split("\n", 1)[0]?.trim() || ""
    if (skipHeadings.has(firstLine)) continue
    if (firstLine === "# 本次提示词") {
      // 只保留其中的「## 本篇任务」片段，去掉通用风格规则示例
      const taskMatch = section.match(/## 本篇任务[\s\S]*/)
      if (taskMatch) kept.push(taskMatch[0].trim())
      continue
    }
    kept.push(section.trim())
  }
  const merged = kept.join("\n\n").trim()
  return merged.length <= maxChars ? merged : compactTextWindow(merged, maxChars)
}
