/**
 * 小红书 3:4 杂志图文滑卡 & 微信朋友圈金句海报纯结构解析器（前后端与单测共享）
 */

export type SocialSlideKind = "cover" | "section" | "metrics" | "quote" | "takeaway"

export interface SocialCardSlide {
  id: string
  kind: SocialSlideKind
  indexLabel: string
  kicker: string
  heading: string
  body: string
  bullets: string[]
  metrics: Array<{ value: string; label: string; note?: string }>
  quote?: string
}

export interface MomentsQuoteCard {
  id: string
  quote: string
  contextTitle: string
  sourceTitle: string
  accountName: string
  dateLabel: string
}

export interface SocialCardDeck {
  xhsSlides: SocialCardSlide[]
  momentsQuotes: MomentsQuoteCard[]
}

function stripMarkdownInline(raw: string): string {
  return raw
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/==([^=\n]+)==/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

function extractDigest(markdown: string): string {
  const cleaned = markdown
    .replace(/```[\s\S]*?```/g, "")
    .split(/\n{2,}/)
    .map(b => b.trim())
    .filter(b => b && !/^#/.test(b) && !/^!\[/.test(b) && !/^---/.test(b))

  for (const block of cleaned) {
    if (/^>\s*\[!SUMMARY\]/i.test(block)) {
      const text = stripMarkdownInline(block.replace(/^>\s*\[!SUMMARY\]\s*/i, "").replace(/^>\s*/gm, ""))
      if (text) return text.slice(0, 72)
    }
  }
  for (const block of cleaned) {
    if (/^>/.test(block) || /^[-*+]\s/.test(block) || /^\|/.test(block)) continue
    const text = stripMarkdownInline(block)
    if (text.length >= 16) return text.slice(0, 72)
  }
  return "一篇精排刊物笔记，划动查看核心要点。"
}

export function buildSocialCardDeck(input: {
  title: string
  markdown: string
  accountName?: string
  dateLabel?: string
}): SocialCardDeck {
  const cleanTitle = (input.title || "").trim() || "未命名文章"
  const raw = (input.markdown || "").replace(/\r\n/g, "\n")
  const accountName = (input.accountName || "").trim() || "Dashy 专栏"
  const dateLabel =
    input.dateLabel
    || new Date().toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" })

  const withoutCode = raw.replace(/```[\s\S]*?```/g, "")
  const digest = extractDigest(withoutCode)

  const xhsSlides: SocialCardSlide[] = [
    {
      id: "xhs-cover",
      kind: "cover",
      indexLabel: "COVER",
      kicker: accountName,
      heading: cleanTitle,
      body: digest,
      bullets: [],
      metrics: [],
    },
  ]

  const momentsQuotes: MomentsQuoteCard[] = []
  const secondaryQuotes: MomentsQuoteCard[] = []

  // 提取所有引用金句：优先普通金句引文，其次导读/要点卡片
  const quoteBlocks = [...withoutCode.matchAll(/(?:^|\n)((?:>\s*.+\n?)+)/g)]
  for (const match of quoteBlocks) {
    const rawBlock = match[1].trim()
    if (/^>\s*\[!(METRICS|WARNING|CAUTION|NOTE)\]/i.test(rawBlock)) continue
    const isCallout = /^>\s*\[!(SUMMARY|KEY|TIP|IMPORTANT)\]/i.test(rawBlock)
    const stripped = stripMarkdownInline(
      rawBlock
        .replace(/^>\s*\[!(SUMMARY|KEY|TIP|IMPORTANT)\]\s*/i, "")
        .replace(/^>\s*/gm, ""),
    )
    if (stripped.length >= 12 && stripped.length <= 140) {
      const target = isCallout ? secondaryQuotes : momentsQuotes
      target.push({
        id: `quote-${momentsQuotes.length + secondaryQuotes.length + 1}`,
        quote: stripped,
        contextTitle: cleanTitle,
        sourceTitle: `摘自《${cleanTitle}》`,
        accountName,
        dateLabel,
      })
    }
  }
  momentsQuotes.push(...secondaryQuotes)

  // 若文章无引用块，从 ==高亮== 或首句提炼金句兜底
  if (momentsQuotes.length === 0) {
    const highlights = [...withoutCode.matchAll(/==([^=\n]{8,90})==/g)].map(m => m[1].trim())
    highlights.slice(0, 3).forEach((hl, i) => {
      momentsQuotes.push({
        id: `hl-${i + 1}`,
        quote: hl,
        contextTitle: cleanTitle,
        sourceTitle: `摘自《${cleanTitle}》`,
        accountName,
        dateLabel,
      })
    })
  }
  if (momentsQuotes.length === 0) {
    momentsQuotes.push({
      id: "quote-fallback",
      quote: digest,
      contextTitle: cleanTitle,
      sourceTitle: `摘自《${cleanTitle}》`,
      accountName,
      dateLabel,
    })
  }

  // 提取 [!METRICS] 作为一张独立数据信息卡
  const metricsMatch = withoutCode.match(/>[ \t]*\[!METRICS\][^\n]*\n((?:>[ \t]*[^\n]+\n?)+)/i)
  if (metricsMatch) {
    const rows: Array<{ value: string; label: string; note?: string }> = []
    for (const line of metricsMatch[1].split("\n")) {
      const cleaned = line.replace(/^>\s*/, "").trim()
      if (!cleaned) continue
      const parts = cleaned.split(/\s*[|｜]\s*/).map(s => stripMarkdownInline(s)).filter(Boolean)
      if (parts.length >= 2) {
        rows.push(parts[2] ? { value: parts[0], label: parts[1], note: parts[2] } : { value: parts[0], label: parts[1] })
      }
    }

    if (rows.length > 0) {
      xhsSlides.push({
        id: "xhs-metrics",
        kind: "metrics",
        indexLabel: "DATA",
        kicker: "核心数据一览",
        heading: cleanTitle.slice(0, 26),
        body: "文章关键指标提炼",
        bullets: [],
        metrics: rows.slice(0, 4),
      })
    }
  }

  // 按 ## 二级章节拆成 3~5 张核心干货卡片
  const sectionParts = withoutCode.split(/^##\s+/m).slice(1)
  sectionParts.slice(0, 5).forEach((chunk, idx) => {
    const lines = chunk.split("\n")
    const heading = stripMarkdownInline(lines[0] || "").replace(/^\d{1,2}\s+/, "")
    if (!heading) return
    const rest = lines.slice(1).join("\n")
    const bullets = [...rest.matchAll(/^[-*+]\s+(.+)$/gm)]
      .map(m => stripMarkdownInline(m[1]))
      .filter(Boolean)
      .slice(0, 4)

    const proseParas = rest
      .split(/\n{2,}/)
      .map(p => p.trim())
      .filter(p => p && !/^(#|!\[|>|[-*+]\s|\d+\.\s|\||---)/.test(p))
      .map(stripMarkdownInline)
      .filter(Boolean)

    const body = (proseParas[0] || proseParas[1] || "").slice(0, 125)
    if (!body && bullets.length === 0) return

    xhsSlides.push({
      id: `xhs-sec-${idx + 1}`,
      kind: "section",
      indexLabel: String(idx + 1).padStart(2, "0"),
      kicker: `要点 ${String(idx + 1).padStart(2, "0")}`,
      heading,
      body,
      bullets,
      metrics: [],
    })
  })

  // 至少补一张金句卡作为高收藏收尾
  if (momentsQuotes[0]) {
    xhsSlides.push({
      id: "xhs-quote-end",
      kind: "quote",
      indexLabel: "QUOTE",
      kicker: "本篇金句收藏",
      heading: cleanTitle,
      body: "",
      bullets: [],
      metrics: [],
      quote: momentsQuotes[0].quote,
    })
  }

  return {
    xhsSlides: xhsSlides.slice(0, 8),
    momentsQuotes: momentsQuotes.slice(0, 6),
  }
}
