import { h5Editions } from "../../shared/h5Editions"
import { isClosingComicAlt } from "../../shared/closingComic"
import MarkdownIt from "markdown-it"
import hljs from "highlight.js"
import { markdownItMath } from "./mathPlugin"
import {
  applyChinesePunctuation,
  applyPanguSpacing,
  DEFAULT_WECHAT_TYPOGRAPHY_OPTIONS,
  hasManualChapterPrefix,
  isWechatNativeUrl,
  type WechatTypographyOptions,
} from "../../shared/wechatTypography"

type CalloutType = "note" | "tip" | "important" | "warning" | "caution" | "summary" | "metrics"

const CALLOUT_META: Record<Exclude<CalloutType, "metrics">, { label: string; glyph: string }> = {
  summary: { label: "导读摘要", glyph: "◈" },
  note: { label: "说明", glyph: "ℹ" },
  tip: { label: "实用建议", glyph: "✦" },
  important: { label: "核心观点", glyph: "◆" },
  warning: { label: "注意", glyph: "▲" },
  caution: { label: "风险提示", glyph: "!" },
}

const GENERIC_ALT_SET = new Set(["", "image", "img", "图片", "文章配图", "配图", "插图", "photo", "picture"])

function normalizeLanguageLabel(language: string): string {
  const clean = language.trim().toLowerCase()
  if (!clean) return "CODE"
  const aliases: Record<string, string> = {
    js: "JavaScript",
    ts: "TypeScript",
    tsx: "TSX",
    jsx: "JSX",
    py: "Python",
    sh: "Shell",
    bash: "Bash",
    zsh: "Shell",
    yml: "YAML",
    yaml: "YAML",
    md: "Markdown",
    sql: "SQL",
    json: "JSON",
    html: "HTML",
    css: "CSS",
    go: "Go",
    rust: "Rust",
  }
  return aliases[clean] || clean.toUpperCase()
}

function highlightCode(source: string, language: string): string {
  const safeLang = language.trim().replace(/[^a-zA-Z0-9_+-]/g, "")
  const lower = safeLang.toLowerCase()
  if (lower === "mermaid" || lower === "chart") {
    const encoded = encodeURIComponent(source.trim())
    const caption = lower === "mermaid" ? "流程图 · 导出微信时自动转为 2× 高清图" : "数据图 · 导出微信时自动转为 2× 高清图"
    return `<section class="wx-diagram-block" data-diagram-kind="${lower}" data-diagram-source="${encoded}"><div class="wx-diagram-stage"><pre class="wx-diagram-fallback">${MarkdownIt().utils.escapeHtml(source)}</pre></div><p class="wx-diagram-caption">${caption}</p></section>`
  }
  if (safeLang && hljs.getLanguage(safeLang)) {
    try {
      const html = hljs.highlight(source, { language: safeLang, ignoreIllegals: true }).value
      return `<pre class="custom" data-lang="${safeLang}"><code class="hljs language-${safeLang}">${html}</code></pre>`
    } catch {
      // 未识别的语言回退为安全转义文本。
    }
  }
  return `<pre class="custom" data-lang="${safeLang}"><code class="hljs">${MarkdownIt().utils.escapeHtml(source)}</code></pre>`
}

const parser = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  highlight: highlightCode,
}).use(markdownItMath)

function enhanceHeadings(root: HTMLElement, autoChapterNumbers: boolean): void {
  let chapterIndex = 0
  root.querySelectorAll<HTMLHeadingElement>("h1, h2, h3, h4, h5, h6").forEach(heading => {
    const rawText = heading.textContent?.trim() || ""
    const content = document.createElement("span")
    content.className = "content"
    content.innerHTML = heading.innerHTML

    const prefix = document.createElement("span")
    prefix.className = "prefix"
    prefix.setAttribute("aria-hidden", "true")

    if (heading.tagName === "H2" && autoChapterNumbers && rawText && !hasManualChapterPrefix(rawText)) {
      chapterIndex += 1
      const num = document.createElement("span")
      num.className = "chapter-num"
      num.textContent = String(chapterIndex).padStart(2, "0")
      prefix.appendChild(num)
      heading.classList.add("has-chapter-num")
    }

    const suffix = document.createElement("span")
    suffix.className = "suffix"
    suffix.setAttribute("aria-hidden", "true")

    heading.replaceChildren(prefix, content, suffix)
  })
}

function enhanceTables(root: HTMLElement): void {
  root.querySelectorAll<HTMLTableElement>("table").forEach(table => {
    if (
      table.classList.contains("wx-gallery-duo") ||
      table.classList.contains("wx-metrics-table") ||
      table.classList.contains("wx-compare-table") ||
      table.parentElement?.classList.contains("table-container")
    ) {
      return
    }
    const container = document.createElement("div")
    container.className = "table-container"
    table.replaceWith(container)
    container.appendChild(table)
  })
}

function buildMetricsCard(quote: HTMLQuoteElement): boolean {
  const lines = Array.from(quote.querySelectorAll<HTMLParagraphElement>(":scope > p"))
    .flatMap((p: HTMLParagraphElement) => (p.textContent || "").split("\n"))
    .map((line: string) => line.replace(/^\[!METRICS\]\s*/i, "").trim())
    .filter(Boolean)

  const items = lines
    .map((line: string) => {
      const parts = line.split(/\s*[|｜]\s*/).map((s: string) => s.trim()).filter(Boolean)
      if (parts.length < 2) return null
      return { value: parts[0], label: parts[1], note: parts[2] || "" }
    })
    .filter((item): item is { value: string; label: string; note: string } => item !== null)

  if (items.length === 0) return false

  const wrapper = document.createElement("section")
  wrapper.className = "wx-metrics-wrap"
  const table = document.createElement("table")
  table.className = "wx-metrics-table"
  const tbody = document.createElement("tbody")
  const tr = document.createElement("tr")

  items.slice(0, 4).forEach(item => {
    const td = document.createElement("td")
    td.className = "wx-metric-cell"

    const valueEl = document.createElement("div")
    valueEl.className = "wx-metric-value"
    valueEl.textContent = item.value

    const labelEl = document.createElement("div")
    labelEl.className = "wx-metric-label"
    labelEl.textContent = item.label

    td.appendChild(valueEl)
    td.appendChild(labelEl)

    if (item.note) {
      const noteEl = document.createElement("div")
      noteEl.className = "wx-metric-note"
      noteEl.textContent = item.note
      td.appendChild(noteEl)
    }

    tr.appendChild(td)
  })

  tbody.appendChild(tr)
  table.appendChild(tbody)
  wrapper.appendChild(table)
  quote.replaceWith(wrapper)
  return true
}

function quoteLines(quote: HTMLQuoteElement, markerPattern: RegExp): string[] {
  return Array.from(quote.querySelectorAll<HTMLParagraphElement>(":scope > p"))
    .flatMap((p: HTMLParagraphElement) => (p.textContent || "").split("\n"))
    .map((line: string) => line.replace(markerPattern, "").trim())
    .filter(Boolean)
}

function buildMiniProgramCard(quote: HTMLQuoteElement): boolean {
  const lines = quoteLines(quote, /^\[!MINIPROGRAM\]\s*/i)
  const fields: Record<string, string> = {}
  for (const line of lines) {
    const match = line.match(/^([a-zA-Z_-]+)\s*[:：]\s*(.+)$/)
    if (match) {
      fields[match[1].toLowerCase()] = match[2].trim()
    }
  }
  const appid = fields.appid || ""
  const path = fields.path || "pages/index/index"
  const title = fields.title || fields.name || "点击打开小程序"
  const name = fields.name || "微信小程序"
  const image = fields.image || fields.imageurl || fields.cover || ""
  const mode = fields.type?.toLowerCase() === "text" ? "text" : "card"
  if (!appid) return false

  if (mode === "text") {
    const wrap = document.createElement("p")
    wrap.className = "wx-mp-link-wrap"
    const link = document.createElement("a")
    link.className = "wx-mp-link"
    link.setAttribute("href", "")
    link.setAttribute("data-miniprogram-appid", appid)
    link.setAttribute("data-miniprogram-path", path)
    link.setAttribute("data-miniprogram-type", "text")
    link.setAttribute("data-miniprogram-servicetype", "0")
    link.textContent = `⌁ ${title}`
    wrap.appendChild(link)
    quote.replaceWith(wrap)
    return true
  }

  const card = document.createElement("section")
  card.className = "wx-mp-card"
  card.setAttribute("data-miniprogram-appid", appid)
  card.setAttribute("data-miniprogram-path", path)
  card.setAttribute("data-miniprogram-title", title)
  card.setAttribute("data-miniprogram-type", "card")
  card.setAttribute("data-mp-name", name)
  if (image) card.setAttribute("data-miniprogram-imageurl", image)

  const header = document.createElement("section")
  header.className = "wx-mp-head"
  const dot = document.createElement("span")
  dot.className = "wx-mp-badge-dot"
  dot.setAttribute("aria-hidden", "true")
  const nameEl = document.createElement("span")
  nameEl.className = "wx-mp-name"
  nameEl.textContent = name
  header.append(dot, nameEl)
  card.appendChild(header)

  const titleEl = document.createElement("p")
  titleEl.className = "wx-mp-title"
  titleEl.textContent = title
  card.appendChild(titleEl)

  if (image) {
    const media = document.createElement("section")
    media.className = "wx-mp-cover"
    const img = document.createElement("img")
    img.src = image
    img.alt = title
    media.appendChild(img)
    card.appendChild(media)
  }

  const footer = document.createElement("section")
  footer.className = "wx-mp-foot"
  footer.textContent = `小程序 · ${path}`
  card.appendChild(footer)

  quote.replaceWith(card)
  return true
}

function buildCompareCard(quote: HTMLQuoteElement): boolean {
  const lines = quoteLines(quote, /^\[!COMPARE\]\s*/i)
  const rows = lines
    .map(line => line.split(/\s*[|｜]\s*/).map(s => s.trim()))
    .filter(parts => parts.length >= 2 && (parts[0] || parts[1]))
  if (rows.length < 2) return false

  const [headerRow, ...bodyRows] = rows
  const wrap = document.createElement("section")
  wrap.className = "wx-compare-wrap"
  const table = document.createElement("table")
  table.className = "wx-compare-table"
  const tbody = document.createElement("tbody")

  const headTr = document.createElement("tr")
  headerRow.slice(0, 2).forEach((label, idx) => {
    const td = document.createElement("td")
    td.className = idx === 0 ? "wx-compare-head wx-compare-head--left" : "wx-compare-head wx-compare-head--right"
    td.textContent = label
    headTr.appendChild(td)
  })
  tbody.appendChild(headTr)

  bodyRows.forEach(row => {
    const tr = document.createElement("tr")
    row.slice(0, 2).forEach((cell, idx) => {
      const td = document.createElement("td")
      td.className = idx === 0 ? "wx-compare-cell wx-compare-cell--left" : "wx-compare-cell wx-compare-cell--right"
      td.textContent = cell
      tr.appendChild(td)
    })
    tbody.appendChild(tr)
  })

  table.appendChild(tbody)
  wrap.appendChild(table)
  quote.replaceWith(wrap)
  return true
}

function buildTimelineCard(quote: HTMLQuoteElement): boolean {
  const lines = quoteLines(quote, /^\[!TIMELINE\]\s*/i)
  const items = lines
    .map(line => {
      const parts = line.split(/\s*[|｜]\s*/).map(s => s.trim()).filter(Boolean)
      if (parts.length < 2) return null
      return { step: parts[0], title: parts[1], desc: parts[2] || "" }
    })
    .filter((item): item is { step: string; title: string; desc: string } => item !== null)
  if (items.length === 0) return false

  const wrap = document.createElement("section")
  wrap.className = "wx-timeline"

  items.forEach((item, idx) => {
    const row = document.createElement("section")
    row.className = idx === items.length - 1 ? "wx-timeline-item wx-timeline-item--last" : "wx-timeline-item"

    const tag = document.createElement("span")
    tag.className = "wx-timeline-step"
    tag.textContent = item.step

    const title = document.createElement("p")
    title.className = "wx-timeline-title"
    title.textContent = item.title

    row.append(tag, title)
    if (item.desc) {
      const desc = document.createElement("p")
      desc.className = "wx-timeline-desc"
      desc.textContent = item.desc
      row.appendChild(desc)
    }
    wrap.appendChild(row)
  })

  quote.replaceWith(wrap)
  return true
}

function buildFoldCard(quote: HTMLQuoteElement, isQuestion: boolean): boolean {
  const first = quote.firstElementChild
  if (!first || first.tagName !== "P") return false
  const lines = first.innerHTML.replace(/^\[!(?:FOLD|FAQ)\]\s*/i, "").split(/<br\s*\/?>|\n/i)
  const summary = document.createElement("p")
  summary.className = "wx-fold-summary"
  const label = lines.shift() || ""
  // 旧编辑器插入的固定操作提示在微信正文中没有对应按钮。
  summary.innerHTML = isQuestion ? label : label.replace(/^点击展开[：:]\s*/, "")
  if (!summary.textContent?.trim()) summary.textContent = isQuestion ? "常见问题" : "更多内容"

  const body = document.createElement("section")
  body.className = "wx-fold-body"
  if (lines.some(line => line.trim())) {
    const lead = document.createElement("p")
    lead.innerHTML = lines.join("\n")
    body.append(lead)
  }
  // 答案可以含多个段落、列表、链接和配图，保留原节点顺序。
  body.append(...Array.from(quote.children).slice(1))
  const group = document.createElement("section")
  group.className = isQuestion ? "wx-fold wx-faq" : "wx-fold"
  group.append(summary, body)
  quote.replaceWith(group)
  return true
}

function buildFollowCard(quote: HTMLQuoteElement): boolean {
  const lines = quoteLines(quote, /^\[!FOLLOW\]\s*/i)
  if (lines.length === 0) return false

  const card = document.createElement("section")
  card.className = "wx-follow-card"

  const kicker = document.createElement("p")
  kicker.className = "wx-follow-kicker"
  kicker.textContent = "互动与关注"
  card.appendChild(kicker)

  const title = document.createElement("p")
  title.className = "wx-follow-title"
  title.textContent = lines[0]
  card.appendChild(title)

  if (lines.length > 1) {
    const desc = document.createElement("p")
    desc.className = "wx-follow-desc"
    desc.textContent = lines.slice(1).join(" ")
    card.appendChild(desc)
  }

  quote.replaceWith(card)
  return true
}

function enhanceQuotes(root: HTMLElement): void {
  root.querySelectorAll<HTMLQuoteElement>("blockquote").forEach(quote => {
    const firstParagraph = quote.querySelector(":scope > p")
    const marker = firstParagraph?.textContent?.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|SUMMARY|KEY|METRICS|MINIPROGRAM|COMPARE|TIMELINE|FOLD|FAQ|FOLLOW)\]\s*/i)
    if (!marker || !firstParagraph) {
      quote.classList.add("multiquote-1")
      return
    }

    const rawType = marker[1].toLowerCase()
    if (rawType === "metrics" && buildMetricsCard(quote)) return
    if (rawType === "miniprogram" && buildMiniProgramCard(quote)) return
    if (rawType === "compare" && buildCompareCard(quote)) return
    if (rawType === "timeline" && buildTimelineCard(quote)) return
    if ((rawType === "fold" || rawType === "faq") && buildFoldCard(quote, rawType === "faq")) return
    if (rawType === "follow" && buildFollowCard(quote)) return

    if (rawType !== "key" && !Object.prototype.hasOwnProperty.call(CALLOUT_META, rawType)) return
    const type: Exclude<CalloutType, "metrics"> =
      rawType === "key" ? "summary" : (rawType as Exclude<CalloutType, "metrics">)

    firstParagraph.innerHTML = firstParagraph.innerHTML.replace(
      /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|SUMMARY|KEY|METRICS|MINIPROGRAM|COMPARE|TIMELINE|FOLD|FAQ|FOLLOW)\]\s*(?:<br\s*\/?>\s*)?/i,
      "",
    )
    if (!firstParagraph.textContent?.trim()) {
      firstParagraph.remove()
    }
    quote.classList.add("callout", `callout-${type}`)

    const meta = CALLOUT_META[type]
    const title = document.createElement("div")
    title.className = "callout-title"

    const iconSpan = document.createElement("span")
    iconSpan.className = "callout-icon"
    iconSpan.setAttribute("aria-hidden", "true")
    iconSpan.textContent = meta.glyph

    const labelSpan = document.createElement("span")
    labelSpan.className = "callout-label"
    labelSpan.textContent = meta.label

    title.append(iconSpan, labelSpan)
    quote.prepend(title)
  })
}

function enhanceTaskLists(root: HTMLElement): void {
  root.querySelectorAll<HTMLLIElement>("li").forEach(item => {
    const match = item.innerHTML.match(/^\s*\[([ xX])\]\s*/)
    if (!match) return

    item.classList.add("task-list-item")
    item.innerHTML = item.innerHTML.replace(/^\s*\[([ xX])\]\s*/, "")

    const status = document.createElement("span")
    status.className = "task-list-status"
    status.setAttribute("aria-hidden", "true")
    status.textContent = match[1].toLowerCase() === "x" ? "✓" : "○"
    item.prepend(status)
  })
}

function enhanceImages(root: HTMLElement): void {
  root.querySelectorAll<HTMLImageElement>("p > img:only-child").forEach(image => {
    const paragraph = image.parentElement
    if (!paragraph) return
    const existingAlt = image.getAttribute("alt")?.trim() || ""

    // 漫画本身已有格内旁白，要独占文末整行，避免与上一张配图合并为画册。
    if (isClosingComicAlt(existingAlt) && /^\/api\/images\/uploads\/[\w.-]+\.png$/.test(image.getAttribute("src") || "")) {
      const section = document.createElement("section")
      section.className = "wx-closing-comic"
      paragraph.replaceWith(section)
      section.appendChild(image)
      image.style.cssText = "display:block;width:100%;max-width:100%;height:auto;margin:0"
      return
    }

    // 文件名由微信切片导出器生成。重新插入时应纵向接排，不能自动变成横滑相册或文件名图注。
    if (/^微信切片-\d{3,}$/.test(existingAlt)) {
      const strip = document.createElement("section")
      strip.className = "wx-image-slice"
      strip.style.cssText = "margin:0;padding:0;line-height:0"
      image.style.cssText = "display:block;width:100%;max-width:100%;height:auto;margin:0"
      paragraph.replaceWith(strip)
      strip.append(image)
      return
    }

    const figure = document.createElement("figure")
    paragraph.replaceWith(figure)
    figure.appendChild(image)

    const captionParagraph = figure.nextElementSibling
    const captionEmphasis = captionParagraph?.matches("p")
      ? captionParagraph.querySelector(":scope > em:only-child")
      : null

    if (captionEmphasis && captionParagraph) {
      const caption = document.createElement("figcaption")
      caption.innerHTML = captionEmphasis.innerHTML
      figure.appendChild(caption)
      if (!existingAlt) image.setAttribute("alt", caption.textContent?.trim() || "文章配图")
      captionParagraph.remove()
      return
    }

    if (existingAlt && !GENERIC_ALT_SET.has(existingAlt.toLowerCase())) {
      const caption = document.createElement("figcaption")
      caption.textContent = existingAlt
      figure.appendChild(caption)
    } else if (!existingAlt) {
      image.setAttribute("alt", "文章配图")
    }
  })
}

function buildGalleryCardBody(fig: HTMLElement, index: number, total: number, compact = false): HTMLElement {
  const card = document.createElement("section")
  card.className = compact ? "wx-gallery-card wx-gallery-card--duo" : "wx-gallery-card"

  const img = fig.querySelector("img")
  if (img) {
    const media = document.createElement("section")
    media.className = "wx-gallery-media"
    media.appendChild(img.cloneNode(true))
    card.appendChild(media)
  }

  const captionText = fig.querySelector("figcaption")?.textContent?.trim() || ""
  const meta = document.createElement("section")
  meta.className = "wx-gallery-meta"

  const badge = document.createElement("span")
  badge.className = "wx-gallery-index"
  const currentNum = String(index + 1).padStart(2, "0")
  const totalNum = String(total).padStart(2, "0")
  badge.textContent = compact ? currentNum : `${currentNum} / ${totalNum}`
  meta.appendChild(badge)

  if (captionText) {
    const caption = document.createElement("span")
    caption.className = "wx-gallery-caption"
    caption.textContent = captionText
    meta.appendChild(caption)
  }

  card.appendChild(meta)
  return card
}

/**
 * 连续多图自动升级：
 * - 连续 2 张图 → 微信 100% 兼容的双列杂志拼图卡片（table-layout: fixed + 编号图注）
 * - 连续 3+ 张图 → 微信原生横滑画册（overflow-x: scroll + scroll-snap + 编号图卡 + 轻提示）
 * 卡片内部统一使用 <section> / <span>，避免微信公众号清洗 <figure> 时附加浏览器默认边距。
 */
function enhanceMultiImageGalleries(root: HTMLElement): void {
  const children = Array.from(root.children)
  let i = 0
  while (i < children.length) {
    if (children[i].tagName !== "FIGURE") {
      i += 1
      continue
    }
    const run: HTMLElement[] = [children[i] as HTMLElement]
    let j = i + 1
    while (j < children.length && children[j].tagName === "FIGURE") {
      run.push(children[j] as HTMLElement)
      j += 1
    }

    if (run.length === 2) {
      const table = document.createElement("table")
      table.className = "wx-gallery-duo"
      const tbody = document.createElement("tbody")
      const tr = document.createElement("tr")

      run.forEach((fig, idx) => {
        const td = document.createElement("td")
        td.className = "wx-gallery-duo-cell"
        td.appendChild(buildGalleryCardBody(fig, idx, run.length, true))
        tr.appendChild(td)
      })

      tbody.appendChild(tr)
      table.appendChild(tbody)
      run[0].replaceWith(table)
      run.slice(1).forEach(fig => fig.remove())
    } else if (run.length >= 3) {
      const section = document.createElement("section")
      section.className = "wx-gallery-swipe"

      const track = document.createElement("section")
      track.className = "wx-gallery-track"

      run.forEach((fig, idx) => {
        const slide = document.createElement("section")
        slide.className = "wx-gallery-slide"
        slide.appendChild(buildGalleryCardBody(fig, idx, run.length, false))
        track.appendChild(slide)
      })

      const hint = document.createElement("p")
      hint.className = "wx-gallery-hint"
      hint.textContent = `左右滑动查看 · 共 ${run.length} 张`

      section.append(track, hint)
      run[0].replaceWith(section)
      run.slice(1).forEach(fig => fig.remove())
    }

    i = j
  }
}

function enhanceCodeWindows(root: HTMLElement): void {
  root.querySelectorAll<HTMLPreElement>("pre.custom").forEach(pre => {
    if (pre.parentElement?.classList.contains("wx-code-block")) return
    const lang = pre.getAttribute("data-lang") || ""
    const wrapper = document.createElement("section")
    wrapper.className = "wx-code-block"

    const header = document.createElement("section")
    header.className = "wx-code-header"

    const dots = document.createElement("span")
    dots.className = "wx-code-dots"
    dots.setAttribute("aria-hidden", "true")
    const dotColors = ["#ff5f56", "#ffbd2e", "#27c93f"]
    dotColors.forEach(color => {
      const dot = document.createElement("span")
      dot.className = "wx-code-dot"
      dot.style.backgroundColor = color
      dots.appendChild(dot)
    })

    const langBadge = document.createElement("span")
    langBadge.className = "wx-code-lang"
    langBadge.textContent = normalizeLanguageLabel(lang)

    header.append(dots, langBadge)
    pre.replaceWith(wrapper)
    wrapper.append(header, pre)
  })
}

/** 将正文中的 ==高亮词== 转为 <mark class="wx-highlight">（严格跳过 code/pre） */
function enhanceInlineHighlights(root: HTMLElement): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  let current = walker.nextNode()
  while (current) {
    const parent = current.parentElement
    if (
      parent &&
      !parent.closest("code, pre, script, style, .wx-footnotes") &&
      current.nodeValue &&
      current.nodeValue.includes("==")
    ) {
      nodes.push(current as Text)
    }
    current = walker.nextNode()
  }

  nodes.forEach(textNode => {
    const value = textNode.nodeValue || ""
    const regex = /==([^=\n]+?)==/g
    if (!regex.test(value)) return
    regex.lastIndex = 0

    const frag = document.createDocumentFragment()
    let lastIndex = 0
    let match = regex.exec(value)
    while (match) {
      if (match.index > lastIndex) {
        frag.appendChild(document.createTextNode(value.slice(lastIndex, match.index)))
      }
      const mark = document.createElement("mark")
      mark.className = "wx-highlight"
      mark.textContent = match[1]
      frag.appendChild(mark)
      lastIndex = match.index + match[0].length
      match = regex.exec(value)
    }
    if (lastIndex < value.length) {
      frag.appendChild(document.createTextNode(value.slice(lastIndex)))
    }
    textNode.replaceWith(frag)
  })
}

/** 仅对正文纯文本节点执行盘古之白与中文标点微调 */
function enhanceTextMicroTypography(
  root: HTMLElement,
  panguSpacing: boolean,
  smartPunctuation: boolean,
): void {
  if (!panguSpacing && !smartPunctuation) return
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let current = walker.nextNode()
  while (current) {
    const parent = current.parentElement
    if (parent && !parent.closest("code, pre, script, style, .wx-footnotes-url, .wx-code-header, .wx-diagram-block")) {
      let val = current.nodeValue || ""
      if (val.trim()) {
        if (smartPunctuation) val = applyChinesePunctuation(val)
        if (panguSpacing) val = applyPanguSpacing(val)
        current.nodeValue = val
      }
    }
    current = walker.nextNode()
  }
}

/**
 * 外链自动转文末参考脚注：
 * 微信会吞掉非 mp.weixin.qq.com 外链，转为上标 [1] + 文末「参考资料」卡片。
 */
function enhanceExternalLinksToFootnotes(root: HTMLElement): void {
  const footnotes: Array<{ index: number; label: string; url: string }> = []
  const urlToIndex = new Map<string, number>()

  root.querySelectorAll<HTMLAnchorElement>("a[href]").forEach(anchor => {
    const href = anchor.getAttribute("href")?.trim() || ""
    if (!/^https?:\/\//i.test(href) || isWechatNativeUrl(href)) return

    let idx = urlToIndex.get(href)
    const labelText = anchor.textContent?.trim() || href
    if (!idx) {
      idx = footnotes.length + 1
      urlToIndex.set(href, idx)
      footnotes.push({ index: idx, label: labelText === href ? "参考链接" : labelText, url: href })
    }

    const wrapper = document.createElement("span")
    wrapper.className = "wx-ext-link"
    wrapper.innerHTML = anchor.innerHTML

    const sup = document.createElement("sup")
    sup.className = "wx-footnote-ref"
    sup.textContent = `[${idx}]`

    const frag = document.createDocumentFragment()
    frag.append(wrapper, sup)
    anchor.replaceWith(frag)
  })

  if (footnotes.length === 0) return

  const section = document.createElement("section")
  section.className = "wx-footnotes"

  const heading = document.createElement("p")
  heading.className = "wx-footnotes-title"
  heading.textContent = "参考资料"
  section.appendChild(heading)

  const list = document.createElement("section")
  list.className = "wx-footnotes-list"

  footnotes.forEach(item => {
    const row = document.createElement("p")
    row.className = "wx-footnote-item"

    const num = document.createElement("span")
    num.className = "wx-footnote-num"
    num.textContent = `[${item.index}] `

    const label = document.createElement("span")
    label.className = "wx-footnote-label"
    label.textContent = `${item.label}：`

    const url = document.createElement("span")
    url.className = "wx-footnotes-url"
    url.textContent = item.url

    row.append(num, label, url)
    list.appendChild(row)
  })

  section.appendChild(list)
  root.appendChild(section)
}

/** 识别文章首段（若字数在 18~95 字且文首未单独放置导读摘要卡），标记为导语段 */
function markLeadParagraph(root: HTMLElement): void {
  if (root.querySelector(".callout-summary")) return
  const firstBlocks = Array.from(root.children)
  for (const el of firstBlocks) {
    if (el.tagName === "H1") continue
    if (el.tagName === "P") {
      const len = (el.textContent || "").trim().length
      if (len >= 18 && len <= 95) {
        el.classList.add("lead-paragraph")
      }
    }
    break
  }
}

function appendEndColophon(root: HTMLElement): void {
  const colophon = document.createElement("section")
  colophon.className = "wx-colophon"

  const leftLine = document.createElement("span")
  leftLine.className = "wx-colophon-line"

  const mark = document.createElement("span")
  mark.className = "wx-colophon-mark"
  mark.textContent = "END"

  const rightLine = document.createElement("span")
  rightLine.className = "wx-colophon-line"

  colophon.append(leftLine, mark, rightLine)
  root.appendChild(colophon)
}

function ensureImageAlt(root: HTMLElement): void {
  root.querySelectorAll<HTMLImageElement>("img").forEach(image => {
    if (!image.getAttribute("alt")?.trim()) image.setAttribute("alt", "文章配图")
  })
}

export function renderWechatMarkdown(
  markdown: string,
  partialOptions?: Partial<WechatTypographyOptions>,
  templateId?: string,
  articleTitle?: string,
): string {
  if (!markdown.trim()) return ""

  const options: WechatTypographyOptions = {
    ...DEFAULT_WECHAT_TYPOGRAPHY_OPTIONS,
    ...(h5Editions.some(edition => edition.wechat === templateId) && { autoChapterNumbers: false, macCodeWindow: false }),
    ...partialOptions,
  }

  const documentRoot = new DOMParser().parseFromString(
    `<section id="wechat-markdown-root">${parser.render(markdown)}</section>`,
    "text/html",
  )
  const root = documentRoot.querySelector<HTMLElement>("#wechat-markdown-root")
  if (!root) return parser.render(markdown)

  // 微信单独展示发布标题，只去掉与其相同的首个一级标题，保留作者写的其他章节。
  const first = root.firstElementChild
  if (articleTitle?.trim() && first?.tagName === "H1" && first.textContent?.replace(/\s/g, "") === articleTitle.replace(/\s/g, "")) first.remove()

  enhanceHeadings(root, options.autoChapterNumbers)
  enhanceQuotes(root)
  enhanceTaskLists(root)
  enhanceImages(root)
  if (options.multiImageGallery) {
    enhanceMultiImageGalleries(root)
  }
  enhanceTables(root)
  if (options.macCodeWindow) {
    enhanceCodeWindows(root)
  }
  enhanceInlineHighlights(root)
  if (options.externalLinksToFootnotes) {
    enhanceExternalLinksToFootnotes(root)
  }
  if (options.leadParagraph) {
    markLeadParagraph(root)
  }
  enhanceTextMicroTypography(root, options.panguSpacing, options.smartPunctuation)
  if (options.endColophon) {
    appendEndColophon(root)
  }
  ensureImageAlt(root)

  return root.innerHTML
}
