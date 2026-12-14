/**
 * 微信公众号中文微排版、阅读节奏预设与文章可读性体检工具（纯 TS，前后端与单测共享）
 */

export type ReadingRhythmPreset = "compact" | "editorial" | "airy"

export interface WechatTypographyOptions {
  panguSpacing: boolean
  smartPunctuation: boolean
  externalLinksToFootnotes: boolean
  autoChapterNumbers: boolean
  multiImageGallery: boolean
  macCodeWindow: boolean
  leadParagraph: boolean
  endColophon: boolean
  rhythmPreset: ReadingRhythmPreset
}

export const DEFAULT_WECHAT_TYPOGRAPHY_OPTIONS: WechatTypographyOptions = {
  panguSpacing: true,
  smartPunctuation: true,
  externalLinksToFootnotes: true,
  autoChapterNumbers: true,
  multiImageGallery: true,
  macCodeWindow: true,
  leadParagraph: true,
  endColophon: false,
  rhythmPreset: "editorial",
}

const TYPOGRAPHY_STORAGE_KEY = "dashy:wechat-typography-options:v1"

export function loadWechatTypographyOptions(): WechatTypographyOptions {
  if (typeof window === "undefined") return { ...DEFAULT_WECHAT_TYPOGRAPHY_OPTIONS }
  try {
    const raw = window.localStorage.getItem(TYPOGRAPHY_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_WECHAT_TYPOGRAPHY_OPTIONS }
    const parsed = JSON.parse(raw) as Partial<WechatTypographyOptions>
    return {
      ...DEFAULT_WECHAT_TYPOGRAPHY_OPTIONS,
      ...parsed,
      rhythmPreset:
        parsed.rhythmPreset === "compact" || parsed.rhythmPreset === "editorial" || parsed.rhythmPreset === "airy"
          ? parsed.rhythmPreset
          : DEFAULT_WECHAT_TYPOGRAPHY_OPTIONS.rhythmPreset,
    }
  } catch {
    return { ...DEFAULT_WECHAT_TYPOGRAPHY_OPTIONS }
  }
}

export function saveWechatTypographyOptions(options: WechatTypographyOptions): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(TYPOGRAPHY_STORAGE_KEY, JSON.stringify(options))
  } catch {
    // 忽略隐私模式存储限制
  }
}

export interface RhythmSpec {
  id: ReadingRhythmPreset
  label: string
  desc: string
  lineHeight: number
  letterSpacing: string
  paragraphGap: string
  headingTop: string
}

export const READING_RHYTHM_PRESETS: Record<ReadingRhythmPreset, RhythmSpec> = {
  compact: {
    id: "compact",
    label: "紧凑资讯",
    desc: "高信息密度，适合快讯与技术速查",
    lineHeight: 1.72,
    letterSpacing: "0.02em",
    paragraphGap: "14px",
    headingTop: "28px",
  },
  editorial: {
    id: "editorial",
    label: "标准专栏",
    desc: "黄金呼吸感，适合深度评论与长文",
    lineHeight: 1.84,
    letterSpacing: "0.04em",
    paragraphGap: "18px",
    headingTop: "34px",
  },
  airy: {
    id: "airy",
    label: "疏朗散文",
    desc: "宽行距慢阅读，适合故事、游记与随笔",
    lineHeight: 1.96,
    letterSpacing: "0.06em",
    paragraphGap: "22px",
    headingTop: "40px",
  },
}

/** 生成覆盖阅读节奏的轻量 CSS，叠加在当前模板 CSS 之后 */
export function buildRhythmOverrideCss(preset: ReadingRhythmPreset): string {
  const spec = READING_RHYTHM_PRESETS[preset]
  return `
#wemd { line-height: ${spec.lineHeight}; letter-spacing: ${spec.letterSpacing}; }
#wemd p { line-height: ${spec.lineHeight}; letter-spacing: ${spec.letterSpacing}; margin-bottom: ${spec.paragraphGap}; }
#wemd li { line-height: ${spec.lineHeight}; letter-spacing: ${spec.letterSpacing}; }
#wemd h2 { margin-top: ${spec.headingTop}; }
`.trim()
}

// CJK 汉字区段（基本区 + 扩展 A + 兼容区）
const CJK = "\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff"
// 英文、数字及常见货币/百分比/井号前缀
const LATIN_NUM = "A-Za-z0-9"
const URL_RE = /(https?:\/\/[^\s)）>》」』"'<>]+|www\.[^\s)）>》」』"'<>]+)/g

function applyPanguSegment(segment: string): string {
  let out = segment
  // 汉字 后紧跟 英文/数字
  out = out.replace(new RegExp(`([${CJK}])([${LATIN_NUM}])`, "g"), "$1 $2")
  // 英文/数字/% 后紧跟 汉字
  out = out.replace(new RegExp(`([${LATIN_NUM}%])([${CJK}])`, "g"), "$1 $2")
  // 汉字 后紧跟 英文左括号或 $（但不动中文标点）
  out = out.replace(new RegExp(`([${CJK}])([($@#])([${LATIN_NUM}])`, "g"), "$1 $2$3")
  // 英文右括号 后紧跟 汉字
  out = out.replace(new RegExp(`([${LATIN_NUM}])([)])([${CJK}])`, "g"), "$1$2 $3")
  // 清理误插入到中文标点旁的空格
  out = out.replace(/ ([。，、；：？！》」』）】])/g, "$1")
  out = out.replace(/([《「『（【]) /g, "$1")
  return out
}

/**
 * 盘古之白：在中英文、中文与数字之间自动补一个半角空格，
 * 严格跳过 URL，避免破坏链接字符串。
 */
export function applyPanguSpacing(text: string): string {
  if (!text) return text
  const parts = text.split(URL_RE)
  return parts
    .map((part, idx) => (idx % 2 === 1 ? part : applyPanguSegment(part)))
    .join("")
}

/**
 * 中文标点微调（仅用于正文纯文本节点，不碰代码与 URL）：
 * - 连续三个点 ... -> ……
 * - 汉字间的双短横 -- -> ——
 * - 半角直引号包裹中文短语 "..." -> 「...」
 */
export function applyChinesePunctuation(text: string): string {
  if (!text) return text
  const parts = text.split(URL_RE)
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part
      let out = part
      out = out.replace(/\.{3,}/g, "……")
      out = out.replace(
        new RegExp(`"([^"\\n]{1,40}[${CJK}][^"\\n]{0,40})"`, "g"),
        "「$1」",
      )
      out = out.replace(new RegExp(`([${CJK}」』》）】])\\s*--\\s*([${CJK}「『《（【])`, "g"), "$1——$2")
      return out
    })
    .join("")
}

export function isWechatNativeUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === "mp.weixin.qq.com" || host.endsWith(".weixin.qq.com")
  } catch {
    return false
  }
}

export function hasManualChapterPrefix(headingText: string): boolean {
  const trimmed = headingText.trim()
  return /^(?:\d{1,2}[\s.、:：-]|第[一二三四五六七八九十百\d]+[章节部分回讲]|[一二三四五六七八九十]+[、.．]|Part\s*\d+|Step\s*\d+)/i.test(
    trimmed,
  )
}

export interface LongParagraphWarning {
  index: number
  length: number
  preview: string
}

export interface VisualDryZone {
  id: string
  sectionTitle: string
  charCount: number
  insertAfterLine: number
  excerpt: string
  suggestedCaption: string
  suggestedPrompt: string
}

export interface WechatReadabilityReport {
  charCount: number
  readingMinutes: number
  paragraphCount: number
  longParagraphs: LongParagraphWarning[]
  dryZones: VisualDryZone[]
  externalLinkCount: number
  imageCount: number
  missingCaptionImages: number
  imageGalleryGroups: number
  h2Count: number
  calloutCount: number
  highlightCount: number
  score: number
  tips: string[]
}

const GENERIC_IMAGE_ALTS = new Set(["", "image", "img", "图片", "文章配图", "配图", "插图", "photo", "picture"])

export function analyzeWechatReadability(markdown: string): WechatReadabilityReport {
  const raw = (markdown || "").replace(/\r\n/g, "\n")
  if (!raw.trim()) {
    return {
      charCount: 0,
      readingMinutes: 0,
      paragraphCount: 0,
      longParagraphs: [],
      dryZones: [],
      externalLinkCount: 0,
      imageCount: 0,
      missingCaptionImages: 0,
      imageGalleryGroups: 0,
      h2Count: 0,
      calloutCount: 0,
      highlightCount: 0,
      score: 100,
      tips: [],
    }
  }

  // 移除代码块避免误判字数、链接和段落
  const withoutCode = raw.replace(/```[\s\S]*?```/g, "\n")
  const charCount = withoutCode.replace(/\s+/g, "").length
  const readingMinutes = Math.max(1, Math.round(charCount / 420))

  // 统计 H2 / Callout / 高亮
  const h2Count = (withoutCode.match(/^##\s+.+$/gm) || []).length
  const calloutCount = (withoutCode.match(/^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|SUMMARY|KEY|METRICS)\]/gim) || []).length
  const highlightCount = (withoutCode.match(/==[^=\n]+==/g) || []).length

  // 统计非微信外链（排除图片语法 ![alt](url)）
  const linkMatches = [...withoutCode.matchAll(/(?<!!)\[[^\]]+\]\((https?:\/\/[^)\s]+)\)/g)]
  const externalUrls = new Set<string>()
  for (const m of linkMatches) {
    if (!isWechatNativeUrl(m[1])) externalUrls.add(m[1])
  }
  const externalLinkCount = externalUrls.size

  // 分析段落与连续图片组
  const blocks = withoutCode.split(/\n{2,}/).map(b => b.trim()).filter(Boolean)
  const longParagraphs: LongParagraphWarning[] = []
  let paragraphCount = 0
  let imageCount = 0
  let missingCaptionImages = 0
  let consecutiveImageRun = 0
  let imageGalleryGroups = 0

  const flushImageRun = () => {
    if (consecutiveImageRun >= 2) imageGalleryGroups += 1
    consecutiveImageRun = 0
  }

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    const imgOnly = /^!\[([^\]]*)\]\([^)]+\)$/.exec(block)
    if (imgOnly) {
      imageCount += 1
      consecutiveImageRun += 1
      const alt = (imgOnly[1] || "").trim().toLowerCase()
      const nextBlock = blocks[i + 1] || ""
      const hasItalicCaption = /^\*[^*\n]+\*$/.test(nextBlock) || /^_[^_\n]+_$/.test(nextBlock)
      if (GENERIC_IMAGE_ALTS.has(alt) && !hasItalicCaption) {
        missingCaptionImages += 1
      }
      continue
    }

    flushImageRun()

    // 跳过标题、引用、列表、表格、分割线、单独斜体图注
    if (
      /^(#{1,6}\s|>|[-*+]\s|\d+\.\s|\||---|===|\*\*\*)/.test(block) ||
      (/^\*[^*\n]+\*$/.test(block) && i > 0 && /^!\[[^\]]*\]\([^)]+\)$/.test(blocks[i - 1]))
    ) {
      continue
    }

    // 剥离行内链接与样式标记统计纯阅读字数
    const plain = block
      .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[`*_~==]/g, "")
      .replace(/\s+/g, "")
    if (!plain) continue

    paragraphCount += 1
    if (plain.length > 110) {
      longParagraphs.push({
        index: paragraphCount,
        length: plain.length,
        preview: `${plain.slice(0, 26)}…`,
      })
    }
  }
  flushImageRun()

  // 检测正文「视觉干涸区」（连续 > 480 字纯文字且无配图或图表）
  const dryZones: VisualDryZone[] = []
  const rawLines = raw.split("\n")
  let inFence = false
  let currentSection = "导语与开篇"
  let runChars = 0
  let runExcerpt = ""
  let runProseLines: Array<{ lineIdx: number; cumChars: number }> = []

  const flushDryZone = () => {
    if (runChars >= 480 && runProseLines.length > 0) {
      const cleanSection = currentSection.replace(/^#+\s*/, "").trim() || "正文段落"
      const cleanExcerpt = runExcerpt.slice(0, 48)
      // 优先选择干涸区中段（约 50% 字数处）的段落边界插图，避免把图塞在干涸区末尾导致前半段依旧干涸
      let chosenLine = runProseLines[runProseLines.length - 1].lineIdx
      if (runProseLines.length >= 2) {
        const halfTarget = runChars / 2
        let best = runProseLines[0]
        let bestDist = Math.abs(best.cumChars - halfTarget)
        for (let i = 0; i < runProseLines.length - 1; i += 1) {
          const cand = runProseLines[i]
          const dist = Math.abs(cand.cumChars - halfTarget)
          if (dist < bestDist) {
            best = cand
            bestDist = dist
          }
        }
        chosenLine = best.lineIdx
      }
      dryZones.push({
        id: `dry-${chosenLine}-${dryZones.length + 1}`,
        sectionTitle: cleanSection,
        charCount: runChars,
        insertAfterLine: chosenLine,
        excerpt: `${cleanExcerpt}${runExcerpt.length > 48 ? "…" : ""}`,
        suggestedCaption: `${cleanSection} · 场景配图`,
        suggestedPrompt: `为微信公众号深度专栏配一张极简编辑部风格插图，画面安静克制、暖石色调、无文字无水印，呼应小节「${cleanSection}」：${cleanExcerpt}`,
      })
    }
    runChars = 0
    runExcerpt = ""
    runProseLines = []
  }

  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx += 1) {
    const line = rawLines[lineIdx].trim()
    if (/^```/.test(line)) {
      if (!inFence && /^```(?:mermaid|chart)\b/i.test(line)) {
        flushDryZone()
      }
      inFence = !inFence
      continue
    }
    if (inFence || !line) continue

    if (/^!\[[^\]]*\]\([^)]+\)/.test(line)) {
      flushDryZone()
      continue
    }

    if (/^##\s+/.test(line)) {
      flushDryZone()
      currentSection = line.replace(/^##\s+/, "").trim()
      continue
    }

    if (/^(#{1,6}\s|---|===|\*\*\*|\|)/.test(line)) continue

    const plainLine = line
      .replace(/^>\s*(\[![A-Z]+\])?\s*/i, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/^\d+\.\s+/, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[`*_~==]/g, "")
      .replace(/\s+/g, "")
    if (!plainLine) continue

    runChars += plainLine.length
    if (!runExcerpt) runExcerpt = plainLine
    runProseLines.push({ lineIdx, cumChars: runChars })
  }
  flushDryZone()

  // 综合易读性评分（0–100）
  let score = 96
  score -= Math.min(28, longParagraphs.length * 7)
  score -= Math.min(12, dryZones.length * 4)
  if (charCount > 700 && h2Count === 0) score -= 12
  if (charCount > 1000 && calloutCount === 0 && highlightCount === 0) score -= 5
  if (missingCaptionImages > 0) score -= Math.min(10, missingCaptionImages * 3)
  score = Math.max(40, Math.min(100, score))

  const tips: string[] = []
  if (longParagraphs.length > 0) {
    tips.push(`发现 ${longParagraphs.length} 处超长段落（>110 字），手机端容易压迫视线，可用「AI 智能排版」自动拆分。`)
  }
  if (dryZones.length > 0) {
    tips.push(`检测到 ${dryZones.length} 处超过 480 字无配图的「视觉干涸区」，可一键按封面风格补齐插图。`)
  }
  if (externalLinkCount > 0) {
    tips.push(`检测到 ${externalLinkCount} 条站外链接，已自动转为文末「参考资料」编号脚注，避免微信吞链。`)
  }
  if (imageGalleryGroups > 0) {
    tips.push(`检测到 ${imageGalleryGroups} 组连续多图，已自动升级为双图并排 / 横向滑动相册。`)
  }
  if (charCount > 700 && h2Count === 0) {
    tips.push("全文超过 700 字但缺少二级小标题（##），建议补 2~4 个章节锚点提升扫读效率。")
  }
  if (missingCaptionImages > 0) {
    tips.push(`有 ${missingCaptionImages} 张配图缺少图注，补充 alt 描述或下方斜体文字可显著提升图文质感。`)
  }
  if (tips.length === 0) {
    tips.push("段落长度、小标题节奏与图文结构均衡，适合手机端沉浸阅读。")
  }

  return {
    charCount,
    readingMinutes,
    paragraphCount,
    longParagraphs,
    dryZones,
    externalLinkCount,
    imageCount,
    missingCaptionImages,
    imageGalleryGroups,
    h2Count,
    calloutCount,
    highlightCount,
    score,
    tips,
  }
}

/** 在指定行号后安全插入配图与图注，不破坏上下文空行 */
export function insertImageAfterLine(
  markdown: string,
  insertAfterLine: number,
  imageUrl: string,
  caption: string,
): string {
  const lines = (markdown || "").replace(/\r\n/g, "\n").split("\n")
  const idx = Math.max(0, Math.min(lines.length - 1, insertAfterLine))
  const safeCaption = caption.replace(/[\r\n\]]+/g, " ").trim() || "文章配图"
  const block = ["", `![${safeCaption}](${imageUrl})`, ""]
  lines.splice(idx + 1, 0, ...block)
  return lines.join("\n").replace(/\n{3,}/g, "\n\n")
}
