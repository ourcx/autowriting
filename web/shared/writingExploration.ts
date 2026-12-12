/**
 * 文章高质量探索视角预设与四维质量评估共享定义
 * 供前后端共同引用，保持前后端数据结构解耦、方便后续独立优化 UI。
 */

export type ExplorationPresetId =
  | "sharp-commentary"
  | "story-driven"
  | "contrarian-insight"
  | "practical-talk"

export type ExplorationPresetChoice = "auto" | ExplorationPresetId

export interface ExplorationPresetSpec {
  id: ExplorationPresetId
  label: string
  shortLabel: string
  tagline: string
  openingRule: string
  structureRule: string
  voiceRule: string
  bannedMoves: string
}

export const EXPLORATION_PRESETS: readonly ExplorationPresetSpec[] = [
  {
    id: "sharp-commentary",
    label: "犀利深评",
    shortLabel: "犀利深评",
    tagline: "直剖结构性矛盾与利益错位，短句切骨，不做骑墙派",
    openingRule: "前 3 句直接抛出最反常的细节或最刺眼的反差，把矛盾摊在桌面上，不做新闻背景铺垫。",
    structureRule: "按「刺眼现场 → 表面借口 → 利益与规则真相 → 常识追问」递进，每节只打穿一个核心矛盾。",
    voiceRule: "短句为主，敢下笃定判断；用具体动词和画面代替抽象评价，不端架子，不两边找补。",
    bannedMoves: "禁用「一方面……另一方面……」「总而言之」「有关部门应进一步完善」式公文收尾。",
  },
  {
    id: "story-driven",
    label: "现场人物叙事",
    shortLabel: "人物叙事",
    tagline: "从一个具体的人和瞬间切入，用克制细节撑起情绪共鸣",
    openingRule: "开篇直接落在一个真实/典型人物的具体时刻（时间、地点、动作或一句话），让读者瞬间看见画面。",
    structureRule: "以人物处境的变化或关键抉择为暗线，把行业/社会背景嵌在人物故事里，而不是生硬切段讲道理。",
    voiceRule: "克制、诚恳、有体温；少用大词和形容词堆砌，让动作、对话和细节自己说话。",
    bannedMoves: "禁止煽情鸡汤、空洞抒情和强行升华口号，情绪留白给读者自己感受。",
  },
  {
    id: "contrarian-insight",
    label: "反常识破局",
    shortLabel: "反常识破局",
    tagline: "先亮出流行共识再当场拆穿，用一手事实重构读者认知",
    openingRule: "前两句先说出大多数人深信不疑的说法，第三句直接用硬事实或反例掀翻它。",
    structureRule: "按「大家以为的 → 事实真正发生的 → 为什么大众会看错 → 看透之后的真判断」层层翻转。",
    voiceRule: "清醒、犀利、有推演快感；每一层反转都用具体数字、原话或案例钉死，不靠抬杠博眼球。",
    bannedMoves: "禁止为了反常识而故弄玄虚、硬拗概念，也不写「这背后折射出深层原因」这种空话。",
  },
  {
    id: "practical-talk",
    label: "朋友实话聊",
    shortLabel: "朋友实话",
    tagline: "像跟内行朋友喝茶聊真话，直白通透、零说教感",
    openingRule: "像发给懂行朋友的第一段微信，直接从最近最让人嘀咕或踩坑的真问题聊起。",
    structureRule: "先给掏心窝子的结论，再用 2–3 个身边能见到的例子把门道掰开揉碎，最后留一句实在的提醒。",
    voiceRule: "自然口语化但不油腻，多用「说白了」「其实」「你看」这类正常人说话的节奏，绝不居高临下说教。",
    bannedMoves: "禁止使用「赋能」「抓手」「底层逻辑」「闭环」等职场黑话，禁止写成教科书或操作清单。",
  },
] as const

const PRESET_MAP = new Map<ExplorationPresetId, ExplorationPresetSpec>(
  EXPLORATION_PRESETS.map(item => [item.id, item]),
)

export function isExplorationPresetId(value: unknown): value is ExplorationPresetId {
  return typeof value === "string" && PRESET_MAP.has(value as ExplorationPresetId)
}

export function isExplorationPresetChoice(value: unknown): value is ExplorationPresetChoice {
  return value === "auto" || isExplorationPresetId(value)
}

export function getExplorationPreset(id?: ExplorationPresetId | null): ExplorationPresetSpec | undefined {
  return id ? PRESET_MAP.get(id) : undefined
}

/**
 * 为同批次 1–3 篇候选稿分配彼此错开的探索视角，
 * 确保一次探索能真正产出不同切入点的高质量版本，而不是同质化微调。
 */
export function assignExplorationPresets(
  count: number,
  requested?: ExplorationPresetChoice,
): ExplorationPresetId[] {
  const safeCount = Math.max(1, Math.min(3, Math.floor(count) || 1))
  const defaultOrder: ExplorationPresetId[] = [
    "sharp-commentary",
    "contrarian-insight",
    "story-driven",
    "practical-talk",
  ]
  if (!requested || requested === "auto") {
    return defaultOrder.slice(0, safeCount)
  }
  const rest = defaultOrder.filter(id => id !== requested)
  return [requested, ...rest].slice(0, safeCount)
}

export function buildExplorationPresetPrompt(presetId?: ExplorationPresetId): string {
  const preset = getExplorationPreset(presetId)
  if (!preset) return ""
  return [
    `## 本篇探索视角：${preset.label}（${preset.tagline}）`,
    `- 开篇写法：${preset.openingRule}`,
    `- 推进结构：${preset.structureRule}`,
    `- 语感要求：${preset.voiceRule}`,
    `- 避坑约束：${preset.bannedMoves}`,
  ].join("\n")
}

export interface CandidateQualityReport {
  /** 综合质量分（0–100） */
  overall: number
  /** 说人话程度：无翻译腔、公文腔、AI 套话与免责垫话 */
  humanVoice: number
  /** 开头抓力：前 3 句能否立刻拽住读者进入现场或矛盾 */
  openingHook: number
  /** 观点锐度：有无鲜明独立判断，不两头找补 */
  insightSharpness: number
  /** 事实扎实度：细节具体、有据可依、无空洞拔高 */
  factGrounding: number
  /** 一句话主编锐评 */
  verdict: string
  /** 终稿中检测到的 AI 套话/防御腔数量 */
  aiClicheCount: number
  /** 命中的典型 AI 套话词条（至多 6 条） */
  clichesFound: string[]
}

export interface CandidateStageMetric {
  stage: "classify" | "research" | "outline" | "image" | "draft" | "review" | "edit" | "fact_check"
  model: string
  durationMs: number
  inputTokens?: number
  outputTokens?: number
}
