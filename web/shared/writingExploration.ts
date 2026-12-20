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
    tagline: "直剖核心矛盾与现实逻辑，判断清晰、平实有力，不做骑墙派",
    openingRule: "开篇直接点出反直觉的事实或具体现场，把核心问题摊在桌面上，不做空泛背景铺垫。",
    structureRule: "按「现象与反差 → 真实成因 → 现实/市场印证 → 清晰判断或方向」逐层推进，每节给出新信息，绝不车轱辘重复。",
    voiceRule: "克制、笃定、有洞察；用具体事实和准确动词说话，不端架子，也不靠夸张骂街或连环反问撑场。",
    bannedMoves: "禁用「一方面……另一方面……」「总而言之」「有关部门应进一步完善」式公文套话，也不刻意咆哮或硬凹金句。",
  },
  {
    id: "story-driven",
    label: "现场人物叙事",
    shortLabel: "人物叙事",
    tagline: "从一个具体的人和瞬间切入，用克制细节撑起共鸣",
    openingRule: "开篇落在一个真实人物或一线团队的具体处境上，让读者自然进入场景。",
    structureRule: "以人物经历和关键变化为线索，把行业逻辑嵌在具体事例里自然展开，不生硬切段讲大道理。",
    voiceRule: "平实、诚恳、有体温；少用形容词堆砌，让动作、对话和细节自己说话。",
    bannedMoves: "禁止煽情鸡汤、空洞抒情和强行升华口号，把判断空间留给读者。",
  },
  {
    id: "contrarian-insight",
    label: "反常识破局",
    shortLabel: "反常识破局",
    tagline: "先亮出流行做法再摆一手事实拆解，重构读者认知",
    openingRule: "先平实说出大家普遍相信或正在做的事，再用一线事实或数据自然转折。",
    structureRule: "按「主流做法 → 一线真实情况 → 错位原因 → 更清醒的判断」层层推进，每层都有新论据。",
    voiceRule: "冷静、透彻、有推演感；每一层拆解都靠事实、数字或原话立住，不靠抬杠博眼球。",
    bannedMoves: "禁止为了反常识而故弄玄虚、硬拗概念，也不写「这背后折射出深层原因」这种空话。",
  },
  {
    id: "practical-talk",
    label: "朋友实话聊",
    shortLabel: "朋友实话",
    tagline: "像跟内行朋友喝茶聊真话，直白通透、零说教感",
    openingRule: "像跟懂行朋友聊天一样，直接从眼下最让人纠结或容易走偏的真问题说起。",
    structureRule: "先亮明白底结论，再用 2–3 个身边能见到的例子把门道讲透，最后落到实在的判断或方向。",
    voiceRule: "自然口语化但不油腻，行文松弛流畅，绝不居高临下说教，也不绕圈重复。",
    bannedMoves: "禁止使用「赋能」「抓手」「底层逻辑」「闭环」等职场黑话，禁止写成空洞口号。",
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
