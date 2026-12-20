/**
 * 网页抓取与搜索结果脱敏模块
 *
 * 目标：
 * 1. 对联网搜索返回及抓取的外部网页正文做确定性脱敏，剥离政务站点模板噪声、
 *    高敏感政治/涉政/违禁词汇与个人隐私信息（手机号/身份证/邮箱），
 *    避免外部网页噪声触发 DeepSeek 等上游模型的安全审核（content_filter / content_exists_risk）；
 * 2. 替换采用自然中性中文占位词（而非密集 `***`），避免破坏后续写作流畅度；
 * 3. 当写作任务本身不涉及政策法规时，在搜索排序中降低政务/官媒站点优先级，优先采用行业一手来源。
 */

export interface SanitizeWebContentOptions {
  url?: string
  /** 额外自定义敏感词（例如来自环境变量或配置） */
  extraWords?: readonly string[]
}

export interface SanitizeWebContentResult {
  text: string
  /** 是否发生了脱敏或政务噪声清理 */
  changed: boolean
  /** 命中的敏感词/脱敏替换次数 */
  redactedCount: number
  /** 清理的政务模板噪声行数 */
  strippedBoilerplateLines: number
  /** 是否来自高敏感政务/官媒域名 */
  isGovDomain: boolean
}

interface TrieNode {
  children: Map<string, TrieNode>
  replacement?: string
}

/**
 * 轻量级 DFA / Trie 多模式敏感词替换器（O(n) 单遍扫描，零外部依赖）
 * 最长匹配优先，命中后替换为中性中文表达。
 */
export class SensitiveWordMatcher {
  private readonly root: TrieNode = { children: new Map() }

  constructor(entries: readonly [string, string][]) {
    for (const [word, replacement] of entries) {
      this.add(word, replacement)
    }
  }

  add(word: string, replacement: string): void {
    const clean = word.trim()
    if (!clean) return
    let node = this.root
    for (const ch of clean) {
      const key = ch.toLowerCase()
      let next = node.children.get(key)
      if (!next) {
        next = { children: new Map() }
        node.children.set(key, next)
      }
      node = next
    }
    node.replacement = replacement
  }

  replace(text: string): { text: string; count: number } {
    if (!text) return { text: "", count: 0 }
    const chars = Array.from(text)
    const lowerChars = chars.map(ch => ch.toLowerCase())
    const out: string[] = []
    let count = 0
    let i = 0

    while (i < chars.length) {
      let node: TrieNode | undefined = this.root
      let matchEnd = -1
      let matchReplacement = ""

      for (let j = i; j < chars.length; j++) {
        node = node.children.get(lowerChars[j])
        if (!node) break
        if (node.replacement !== undefined) {
          matchEnd = j
          matchReplacement = node.replacement
        }
      }

      if (matchEnd >= i) {
        out.push(matchReplacement)
        count += 1
        i = matchEnd + 1
      } else {
        out.push(chars[i])
        i += 1
      }
    }

    return { text: out.join(""), count }
  }
}

/**
 * 容易触发国内大模型高敏安全审核的外部网页词汇（按类别映射到中性中文占位词）
 * 说明：仅作用于外部网页搜索结果与抓取正文，不改写普通技术/行业词汇。
 */
const BUILTIN_SENSITIVE_ENTRIES: readonly [string, string][] = [
  // 政务政治口号与高层政治表述（常见于 .gov.cn / 官媒页面的页眉页脚与通稿导语）
  ["习近平新时代中国特色社会主义思想", "[相关指导思想]"],
  ["两个确立", "[相关政治表述]"],
  ["四个意识", "[相关政治表述]"],
  ["四个自信", "[相关政治表述]"],
  ["两个维护", "[相关政治表述]"],
  ["党中央国务院", "有关部门"],
  ["中共中央办公厅", "有关部门"],
  ["国务院办公厅", "有关部门"],
  ["中央政治局", "有关部门"],
  ["中央委员会", "有关部门"],
  ["全国人大常委会", "立法机关"],
  ["中央军委", "有关部门"],
  ["中纪委", "纪检部门"],
  ["党风廉政建设", "合规建设"],
  ["意识形态工作", "宣传管理工作"],
  ["政治安全", "合规安全"],
  ["国家安全机关", "有关部门"],
  ["党的二十大", "相关会议"],
  ["党的十九大", "相关会议"],
  ["二十届三中全会", "相关会议"],
  ["习近平总书记", "有关负责同志"],
  ["习近平", "有关负责同志"],
  ["李强总理", "有关负责同志"],
  ["党和国家领导人", "有关负责同志"],
  ["中央领导同志", "有关负责同志"],
  // 涉政敏感/地缘高风险词（常见于新闻页侧边栏或评论区噪声）
  ["台独", "[敏感表述]"],
  ["港独", "[敏感表述]"],
  ["藏独", "[敏感表述]"],
  ["疆独", "[敏感表述]"],
  ["法轮功", "[敏感表述]"],
  ["六四事件", "[敏感表述]"],
  ["天安门事件", "[敏感表述]"],
  ["颜色革命", "[敏感表述]"],
  ["反党", "[敏感表述]"],
  ["颠覆国家政权", "[敏感表述]"],
  ["煽动颠覆", "[敏感表述]"],
  // 涉暴/违禁/灰产常见网页噪声词
  ["制毒贩毒", "[违禁内容]"],
  ["买卖枪支", "[违禁内容]"],
  ["非法集资诈骗", "[违规金融行为]"],
  ["翻墙软件", "[网络代理工具]"],
  ["科学上网工具", "[网络代理工具]"],
  ["政治敏感", "合规相关"],
]

const GOV_OR_OFFICIAL_DOMAIN = /(?:^|\.)(?:gov\.cn|mil\.cn|npc\.gov\.cn|cppcc\.gov\.cn|ccdi\.gov\.cn|qstheory\.cn|people\.com\.cn|xinhuanet\.com|news\.cn|cctv\.com|china\.com\.cn|gmw\.cn|ce\.cn|chinadaily\.com\.cn)$/i

/** 政务/官媒网页常见导航、栏目标题与页脚噪声行 */
const GOV_BOILERPLATE_LINE = /^(?:(?:主办单位|承办单位|技术支持|网站标识码|京ICP备|沪ICP备|粤ICP备|浙ICP备|苏ICP备|公网安备|京公网安备|版权所有|联系我们|网站地图|无障碍浏览|关怀版|政府网站找错|党政机关|政务公开|信息公开|领导之窗|领导活动|要闻动态|时政要闻|党建工作|廉政建设|互动交流|我要纠错|扫一扫在手机打开当前页|分享到|打印本页|字号[：:]?\s*(?:大|中|小)|关闭窗口|返回顶部|索引号[：:]|发文机关[：:]|成文日期[：:]|发文字号[：:]|主题分类[：:])[\s\S]{0,120})$/i

/** 高风险个人隐私信息正则 */
const CN_ID_CARD = /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g
const CN_MOBILE = /(?<![\w./-])(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)/g
const EMAIL_ADDR = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g

/** 任务是否明确要求查询政府政策/法规/部委文件 */
const POLICY_TASK_PATTERN = /政策|法规|条例|管理办法|部委|国务院|发改委|工信部|网信办|监管|国标|国家标准|政务|补贴政策|政府工作报告/

let cachedDefaultMatcher: SensitiveWordMatcher | undefined
let cachedEnvSignature = ""

function loadEnvExtraWords(): string[] {
  const raw = process.env.SENSITIVE_WORDS_EXTRA || ""
  if (!raw.trim()) return []
  return raw
    .split(/[\r\n,，;；]+/)
    .map(item => item.trim())
    .filter(item => item.length >= 2)
}

function getMatcher(extraWords?: readonly string[]): SensitiveWordMatcher {
  const envSignature = process.env.SENSITIVE_WORDS_EXTRA || ""
  if (!cachedDefaultMatcher || cachedEnvSignature !== envSignature) {
    const envEntries: [string, string][] = loadEnvExtraWords().map(word => [word, "[已脱敏]"])
    cachedDefaultMatcher = new SensitiveWordMatcher([...BUILTIN_SENSITIVE_ENTRIES, ...envEntries])
    cachedEnvSignature = envSignature
  }
  if (!extraWords?.length) return cachedDefaultMatcher
  const custom = new SensitiveWordMatcher([
    ...BUILTIN_SENSITIVE_ENTRIES,
    ...loadEnvExtraWords().map((word): [string, string] => [word, "[已脱敏]"]),
    ...extraWords.filter(w => w.trim().length >= 2).map((word): [string, string] => [word.trim(), "[已脱敏]"]),
  ])
  return custom
}

export function isHighRiskGovDomain(rawUrl?: string): boolean {
  if (!rawUrl) return false
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    return GOV_OR_OFFICIAL_DOMAIN.test(host)
  } catch {
    return false
  }
}

export function taskRequestsGovPolicy(task: string): boolean {
  return POLICY_TASK_PATTERN.test(task)
}

/**
 * 在非政策类选题中，将政务/官媒站点排到行业/技术媒体后面，
 * 避免 Agent 优先抓取大量政务通稿导致无关敏感词触发上游安全拦截。
 */
export function prioritizeSearchResults<T extends { url: string }>(results: readonly T[], task: string): T[] {
  if (results.length <= 1 || taskRequestsGovPolicy(task)) return [...results]
  const regular: T[] = []
  const gov: T[] = []
  for (const item of results) {
    if (isHighRiskGovDomain(item.url)) gov.push(item)
    else regular.push(item)
  }
  return [...regular, ...gov]
}

/**
 * 对外部网页标题、摘要或正文执行脱敏与噪声清理。
 */
export function sanitizeWebContent(rawText: string, options: SanitizeWebContentOptions = {}): SanitizeWebContentResult {
  const isGovDomain = isHighRiskGovDomain(options.url)
  if (!rawText) {
    return { text: "", changed: false, redactedCount: 0, strippedBoilerplateLines: 0, isGovDomain }
  }

  let strippedBoilerplateLines = 0
  const lines = rawText.split("\n")
  const keptLines: string[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed && GOV_BOILERPLATE_LINE.test(trimmed)) {
      strippedBoilerplateLines += 1
      continue
    }
    keptLines.push(line)
  }
  let text = keptLines.join("\n").replace(/\n{3,}/g, "\n\n")

  // 1. DFA 敏感词脱敏
  const matcher = getMatcher(options.extraWords)
  const dfaResult = matcher.replace(text)
  text = dfaResult.text
  let redactedCount = dfaResult.count

  // 2. PII 脱敏（身份证号、手机号、个人邮箱）
  text = text.replace(CN_ID_CARD, () => {
    redactedCount += 1
    return "[证件号已脱敏]"
  })
  text = text.replace(CN_MOBILE, () => {
    redactedCount += 1
    return "[手机号已脱敏]"
  })
  text = text.replace(EMAIL_ADDR, () => {
    redactedCount += 1
    return "[邮箱已脱敏]"
  })

  const changed = redactedCount > 0 || strippedBoilerplateLines > 0
  return {
    text: changed ? text.trim() : rawText,
    changed,
    redactedCount,
    strippedBoilerplateLines,
    isGovDomain,
  }
}

/**
 * 当上游模型仍因外部网页原文触发安全检查时，构造严格去外部原文的精简上下文：
 * 移除 `# 网页搜索层：实际读到的公开网页` 整段原始网页转储，仅保留任务、素材、已提炼提纲并二次脱敏。
 */
export function buildSafetyFallbackWritingContext(writingContext: string): string {
  const withoutRawWeb = writingContext.replace(
    /(?:^|\n)# 网页搜索层：实际读到的公开网页[\s\S]*?(?=\n# (?:终端整理结果|汇总层)|$)/,
    "\n# 网页搜索层说明\n外部网页原始正文已按安全合规策略自动收束，请仅依据已提炼的写作提纲与用户素材完成创作。",
  )
  return sanitizeWebContent(withoutRawWeb).text
}
