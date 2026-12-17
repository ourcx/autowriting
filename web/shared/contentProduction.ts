export type PublishingPlatform = "wechat" | "toutiao" | "xiaohongshu"

export type WritingDnaLayer =
  | "language"
  | "structure"
  | "angle"
  | "material"
  | "cognition"
  | "visual"

export type CreatorFeedbackLayer = WritingDnaLayer | "general"

export const WRITING_DNA_LAYER_LABELS: Record<WritingDnaLayer, string> = {
  language: "词句与节奏",
  structure: "篇章结构",
  angle: "切入视角",
  material: "素材选择",
  cognition: "观点与判断",
  visual: "图文与视觉",
}

export const ARTICLE_WRITING_BASELINE = `# 写作底线
- 全文禁止使用 emoji、表情包和装饰性符号，标题与各级小标题也不例外。
- 事实和数据以素材与已读来源为准，不凭空捏造；同时放开手脚做分析和判断，没查到的细节自然略过，不写免责声明或查证汇报。
- 用自然、有节奏的中文写作，不用空洞开场、机械过渡、机器人式总结和空心黑话；只输出最终正文。
- 涉及理工/工程专业符号、上下标或计算公式时，使用规范格式：简单上下标用 \`t~w~\`、\`CO~2~\`、\`m^2^\`，行内公式用 \`$...$\`，独立公式用 \`$$...$$\`；非公式类文章不要强行加入公式。`

export interface CreatorPersona {
  enabled: boolean
  accountName: string
  accountInfo: string
  personalExperiences: string
  historicalArticles: string
  speakingStyle: string
  expertise: string
  values: string
  audienceRelationship: string
  otherNotes: string
  sourceArticleCount: number
  sourceArticleTitles: string[]
  analyzedAt: string
}

export const EMPTY_CREATOR_PERSONA: CreatorPersona = {
  enabled: false,
  accountName: "",
  accountInfo: "",
  personalExperiences: "",
  historicalArticles: "",
  speakingStyle: "",
  expertise: "",
  values: "",
  audienceRelationship: "",
  otherNotes: "",
  sourceArticleCount: 0,
  sourceArticleTitles: [],
  analyzedAt: "",
}

export interface CreatorWritingProfile {
  persona: CreatorPersona
  audience: string
  stance: string
  tone: string
  languageStyle: string
  bannedPhrases: string[]
  preferredStructure: string
  anglePreference: string
  materialPreference: string
  defaultPlatforms: PublishingPlatform[]
  visualStyle: string
}

export const EMPTY_CREATOR_WRITING_PROFILE: CreatorWritingProfile = {
  persona: { ...EMPTY_CREATOR_PERSONA },
  audience: "",
  stance: "",
  tone: "",
  languageStyle: "",
  bannedPhrases: [],
  preferredStructure: "",
  anglePreference: "",
  materialPreference: "",
  defaultPlatforms: ["wechat"],
  visualStyle: "",
}

const PLATFORM_SET = new Set<PublishingPlatform>(["wechat", "toutiao", "xiaohongshu"])

function text(value: unknown, maxLength = 300): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : ""
}

export function normalizeCreatorPersona(value: unknown): CreatorPersona {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {}
  const sourceArticleCount = typeof source.sourceArticleCount === "number" && Number.isFinite(source.sourceArticleCount)
    ? Math.max(0, Math.min(1000, Math.floor(source.sourceArticleCount)))
    : 0
  const sourceArticleTitles = Array.isArray(source.sourceArticleTitles)
    ? source.sourceArticleTitles
      .flatMap(item => {
        const title = text(item, 120)
        return title ? [title] : []
      })
      .slice(0, 20)
    : []
  return {
    enabled: source.enabled === true,
    accountName: text(source.accountName, 120),
    accountInfo: text(source.accountInfo, 800),
    personalExperiences: text(source.personalExperiences, 2000),
    historicalArticles: text(source.historicalArticles, 2000),
    speakingStyle: text(source.speakingStyle, 1200),
    expertise: text(source.expertise, 1000),
    values: text(source.values, 1000),
    audienceRelationship: text(source.audienceRelationship, 800),
    otherNotes: text(source.otherNotes, 1200),
    sourceArticleCount,
    sourceArticleTitles,
    analyzedAt: text(source.analyzedAt, 40),
  }
}

export function parseCreatorPersonaAnalysis(
  content: string,
  metadata: { accountName: string; sourceArticleCount: number; sourceArticleTitles: string[] },
  analyzedAt = new Date().toISOString(),
): CreatorPersona {
  const unfenced = content.trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
  const start = unfenced.indexOf("{")
  const end = unfenced.lastIndexOf("}")
  if (start < 0 || end <= start) throw new Error("人设分析结果格式不正确")
  const parsed = JSON.parse(unfenced.slice(start, end + 1)) as Record<string, unknown>
  return normalizeCreatorPersona({
    ...parsed,
    enabled: true,
    accountName: text(parsed.accountName, 120) || metadata.accountName,
    sourceArticleCount: metadata.sourceArticleCount,
    sourceArticleTitles: metadata.sourceArticleTitles,
    analyzedAt,
  })
}

export function normalizeCreatorWritingProfile(value: unknown): CreatorWritingProfile {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {}
  const bannedPhrases = Array.isArray(source.bannedPhrases)
    ? source.bannedPhrases.flatMap(item => {
        const phrase = text(item, 40)
        return phrase ? [phrase] : []
      }).slice(0, 30)
    : typeof source.bannedPhrases === "string"
      ? source.bannedPhrases.split(/[，,、\n]/).map(item => item.trim()).filter(Boolean).slice(0, 30)
      : []
  const defaultPlatforms = Array.isArray(source.defaultPlatforms)
    ? [...new Set(source.defaultPlatforms.filter((item): item is PublishingPlatform => PLATFORM_SET.has(item as PublishingPlatform)))]
    : []
  return {
    persona: normalizeCreatorPersona(source.persona),
    audience: text(source.audience),
    stance: text(source.stance),
    tone: text(source.tone),
    languageStyle: text(source.languageStyle, 800),
    bannedPhrases,
    preferredStructure: text(source.preferredStructure, 500),
    anglePreference: text(source.anglePreference, 500),
    materialPreference: text(source.materialPreference, 500),
    defaultPlatforms: defaultPlatforms.length ? defaultPlatforms : ["wechat"],
    visualStyle: text(source.visualStyle),
  }
}

export function formatCreatorPersonaForPrompt(persona: CreatorPersona): string {
  if (!persona.enabled) return ""
  const rows = [
    persona.accountName && `- 账号名称：${persona.accountName}`,
    persona.accountInfo && `- 账号信息与定位：${persona.accountInfo}`,
    persona.personalExperiences && `- 已确认的人物经历：${persona.personalExperiences}`,
    persona.historicalArticles && `- 历史发布内容画像：${persona.historicalArticles}`,
    persona.speakingStyle && `- 日常说话与表达风格：${persona.speakingStyle}`,
    persona.expertise && `- 熟悉领域与能力边界：${persona.expertise}`,
    persona.values && `- 稳定观点与价值取向：${persona.values}`,
    persona.audienceRelationship && `- 与读者的关系：${persona.audienceRelationship}`,
    persona.otherNotes && `- 其他人设信息：${persona.otherNotes}`,
  ].filter(Boolean)
  if (!rows.length) return ""
  return `# 已确认作者人设
${rows.join("\n")}

写作时自然代入这个身份与说话方式；未确认、仅由历史文章推测出的经历不得写成第一人称事实。`
}

export function getCompletedWritingDnaLayers(profile: CreatorWritingProfile): WritingDnaLayer[] {
  const completion: Record<WritingDnaLayer, boolean> = {
    language: Boolean(profile.tone || profile.languageStyle || profile.bannedPhrases.length),
    structure: Boolean(profile.preferredStructure),
    angle: Boolean(profile.anglePreference),
    material: Boolean(profile.materialPreference),
    cognition: Boolean(profile.stance),
    visual: Boolean(profile.visualStyle),
  }
  return (Object.keys(completion) as WritingDnaLayer[]).filter(layer => completion[layer])
}

export function formatCreatorProfileForPrompt(profile: CreatorWritingProfile): string {
  const layers = [
    {
      title: "L1 词句与节奏",
      rows: [
        profile.tone && `- 语气：${profile.tone}`,
        profile.languageStyle && `- 句式、节奏与标点：${profile.languageStyle}`,
        profile.bannedPhrases.length && `- 禁用表达：${profile.bannedPhrases.join("、")}`,
      ].filter(Boolean),
    },
    {
      title: "L2 篇章结构",
      rows: [profile.preferredStructure && `- 常用结构：${profile.preferredStructure}`].filter(Boolean),
    },
    {
      title: "L3 切入视角",
      rows: [profile.anglePreference && `- 常用切入：${profile.anglePreference}`].filter(Boolean),
    },
    {
      title: "L4 素材选择",
      rows: [profile.materialPreference && `- 素材偏好：${profile.materialPreference}`].filter(Boolean),
    },
    {
      title: "L5 观点与判断",
      rows: [profile.stance && `- 长期立场：${profile.stance}`].filter(Boolean),
    },
    {
      title: "L6 图文与视觉",
      rows: [profile.visualStyle && `- 视觉倾向：${profile.visualStyle}`].filter(Boolean),
    },
  ].filter(layer => layer.rows.length)
  if (!layers.length && !profile.audience) return ""
  return `
# 账号写作 DNA
适用情境：${profile.audience ? `主要读者为${profile.audience}` : "以本篇任务指定的读者为准"}。
${layers.map(layer => `## ${layer.title}\n${layer.rows.join("\n")}`).join("\n")}

这些是长期风格偏好，结合本篇主题自然运用即可，不必生搬硬套；真实经历不得代替作者编造。
`
}

const EMOJI_PATTERN = /(?:[#*0-9]\uFE0F?\u20E3)|(?:\p{Regional_Indicator}|\p{Emoji_Modifier})|(?:\p{Extended_Pictographic}(?:\uFE0E|\uFE0F)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0E|\uFE0F)?)*)/gu

export function stripEmoji(value: string): string {
  return value
    .replace(EMOJI_PATTERN, "")
    .replace(/(?:\u200D|\u20E3|\uFE0E|\uFE0F)/g, "")
}

function plainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>#~-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

export interface PlatformVersionComparison {
  sourceCharacters: number
  targetCharacters: number
  lengthDeltaPercent: number
  sharedParagraphPercent: number
  changed: boolean
}

export function comparePlatformVersions(source: string, target: string): PlatformVersionComparison {
  const sourcePlain = plainText(source)
  const targetPlain = plainText(target)
  const sourceParagraphs = source.split(/\n\s*\n/).map(plainText).filter(item => item.length >= 8)
  const targetParagraphs = new Set(target.split(/\n\s*\n/).map(plainText).filter(item => item.length >= 8))
  const shared = sourceParagraphs.filter(item => targetParagraphs.has(item)).length
  const sourceCharacters = Array.from(sourcePlain).length
  const targetCharacters = Array.from(targetPlain).length
  return {
    sourceCharacters,
    targetCharacters,
    lengthDeltaPercent: sourceCharacters
      ? Math.round(((targetCharacters - sourceCharacters) / sourceCharacters) * 100)
      : 0,
    sharedParagraphPercent: sourceParagraphs.length ? Math.round((shared / sourceParagraphs.length) * 100) : 0,
    changed: sourcePlain !== targetPlain,
  }
}

export interface SourceAuditResult {
  sources: Array<{ label: string; url: string }>
  claims: Array<{ text: string; supported: boolean }>
  unsupportedCount: number
}

function normalizeEvidence(value: string): string {
  return value.replace(/[\s,，。％%年月日:：]/g, "").toLowerCase()
}

export function auditArticleSources(article: string, materials: string): SourceAuditResult {
  const sources: Array<{ label: string; url: string }> = []
  const seen = new Set<string>()
  const linkPattern = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)\]}>]+)/g
  for (const match of materials.matchAll(linkPattern)) {
    const url = match[2] || match[3]
    if (!url || seen.has(url)) continue
    seen.add(url)
    let hostname = "来源链接"
    try { hostname = new URL(url).hostname || hostname } catch { /* 保留通用标签 */ }
    sources.push({ label: (match[1] || hostname).slice(0, 80), url })
  }

  const materialEvidence = normalizeEvidence(materials)
  const sentences = plainText(article).split(/(?<=[。！？!?；;])|\n/).map(item => item.trim()).filter(Boolean)
  const claims = sentences.flatMap(sentence => {
    const tokens = sentence.match(/\d+(?:\.\d+)?(?:%|％|万|亿|元|人|个|次|年|月|日|小时|分钟)?/g) || []
    if (!tokens.length) return []
    const supported = tokens.every(token => materialEvidence.includes(normalizeEvidence(token)))
    return [{ text: sentence.slice(0, 160), supported }]
  }).slice(0, 20)
  return { sources, claims, unsupportedCount: claims.filter(claim => !claim.supported).length }
}
