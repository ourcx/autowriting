/**
 * mathPlugin.ts — 微信公众号兼容的 Markdown 数学公式与上下标插件
 *
 * 支持 3 种写法：
 * 1. 行内 LaTeX 公式：$t_w$、$Q = c_p m \Delta t$（防价格误触发：$100 到 $200 不触发）
 * 2. 块级 LaTeX 公式：$$\eta = \frac{Q_0}{W}$$（单行/多行均可）
 * 3. Markdown 原生上下标：t~w~ → t<sub>w</sub>、m^2^ → m<sup>2</sup>（不影响 ~~删除线~~）
 *
 * 渲染机制：
 * - 使用 mathjax-full 将 LaTeX 编译为 fontCache='none' 的纯自包含内联 <svg>
 * - 无需外部字体或 CSS，浏览器预览、复制到公众号后台、推送微信草稿箱三端一致不乱码
 */
import type MarkdownIt from "markdown-it"
import { mathjax } from "mathjax-full/js/mathjax.js"
import { TeX } from "mathjax-full/js/input/tex.js"
import { SVG } from "mathjax-full/js/output/svg.js"
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js"
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js"
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js"

const adaptor = liteAdaptor()
RegisterHTMLHandler(adaptor)

const texInput = new TeX({ packages: AllPackages })
const svgOutput = new SVG({ fontCache: "none" })
const mathDocument = mathjax.document("", { InputJax: texInput, OutputJax: svgOutput })

const svgCache = new Map<string, string>()
const MAX_CACHE = 300

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/**
 * 将 LaTeX 源码渲染为自包含内联 SVG 字符串（兼容微信公众号）
 */
export function renderLatexToWechatSvg(latex: string, displayMode: boolean): string {
  const trimmed = latex.trim()
  if (!trimmed) return ""
  const cacheKey = `${displayMode ? "D" : "I"}:${trimmed}`
  const cached = svgCache.get(cacheKey)
  if (cached) return cached

  try {
    const node = mathDocument.convert(trimmed, { display: displayMode })
    const rawHtml = adaptor.innerHTML(node)
    // 提取内联 <svg ...>...</svg>，去掉 mjx-container 外壳以便微信完美兼容
    const svgMatch = rawHtml.match(/<svg[\s\S]*?<\/svg>/i)
    const svg = svgMatch ? svgMatch[0] : rawHtml
    // 给 svg 补齐微信兼容的 display/max-width 样式
    const styledSvg = svg.replace(
      /<svg\b/i,
      displayMode
        ? '<svg style="max-width:100%;height:auto;display:inline-block;vertical-align:middle;"'
        : '<svg style="max-width:100%;display:inline-block;vertical-align:middle;"',
    )
    const wrapped = displayMode
      ? `<section class="wx-math-block" style="margin:16px 0;padding:8px 4px;text-align:center;overflow-x:auto;max-width:100%;">${styledSvg}</section>`
      : `<span class="wx-math-inline" style="display:inline-block;vertical-align:middle;line-height:1;margin:0 2px;">${styledSvg}</span>`

    if (svgCache.size >= MAX_CACHE) {
      const firstKey = svgCache.keys().next().value
      if (firstKey !== undefined) svgCache.delete(firstKey)
    }
    svgCache.set(cacheKey, wrapped)
    return wrapped
  } catch {
    return displayMode
      ? `<pre class="wx-math-fallback"><code>${escapeHtml(trimmed)}</code></pre>`
      : `<code class="wx-math-fallback">${escapeHtml(trimmed)}</code>`
  }
}

function isValidInlineMathDelimiter(src: string, pos: number): { canOpen: boolean; canClose: boolean } {
  const prev = pos > 0 ? src.charCodeAt(pos - 1) : -1
  const next = pos + 1 < src.length ? src.charCodeAt(pos + 1) : -1
  const isSpace = (ch: number) => ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d
  const isDigit = (ch: number) => ch >= 0x30 && ch <= 0x39

  let canOpen = true
  let canClose = true
  if (prev === 0x20 || prev === 0x09 || (isDigit(next) && next !== -1)) {
    canClose = false
  }
  if (next === -1 || isSpace(next)) {
    canOpen = false
  }
  if (prev === -1 || isSpace(prev)) {
    canClose = false
  }
  // 防止 $100 ... $200 被误识别：若紧跟数字且不是明显公式（如 $2x$），开闭规则会在扫描阶段再校验
  return { canOpen, canClose }
}

export function markdownItMath(md: MarkdownIt): void {
  // 1. 块级公式：$$ ... $$ 或 \[ ... \]（支持单行与多行块，兼容所有 AI 模型常见输出格式）
  md.block.ruler.after("blockquote", "math_block", (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine]
    const maxPos = state.eMarks[startLine]
    if (startPos + 2 > maxPos) return false
    const opener = state.src.slice(startPos, startPos + 2)
    if (opener !== "$$" && opener !== "\\[") return false
    const closer = opener === "$$" ? "$$" : "\\]"

    const firstLineRest = state.src.slice(startPos + 2, maxPos).trim()
    // 单行块级公式：$$E = mc^2$$ 或 \[E = mc^2\]
    if (firstLineRest.endsWith(closer) && firstLineRest.length > 2) {
      if (silent) return true
      const token = state.push("math_block", "math", 0)
      token.block = true
      token.content = firstLineRest.slice(0, -2).trim()
      token.map = [startLine, startLine + 1]
      state.line = startLine + 1
      return true
    }

    // 多行块级公式
    let nextLine = startLine + 1
    let found = false
    let closingRemainder = ""
    while (nextLine < endLine) {
      const lineStart = state.bMarks[nextLine] + state.tShift[nextLine]
      const lineEnd = state.eMarks[nextLine]
      const lineText = state.src.slice(lineStart, lineEnd)
      const closeIdx = lineText.indexOf(closer)
      if (closeIdx !== -1) {
        found = true
        closingRemainder = lineText.slice(0, closeIdx)
        break
      }
      nextLine += 1
    }
    if (!found) return false
    if (silent) return true

    const bodyLines: string[] = []
    if (firstLineRest) bodyLines.push(firstLineRest)
    for (let l = startLine + 1; l < nextLine; l++) {
      bodyLines.push(state.src.slice(state.bMarks[l], state.eMarks[l]))
    }
    if (closingRemainder.trim()) bodyLines.push(closingRemainder)

    const token = state.push("math_block", "math", 0)
    token.block = true
    token.content = bodyLines.join("\n").trim()
    token.map = [startLine, nextLine + 1]
    state.line = nextLine + 1
    return true
  }, { alt: ["paragraph", "reference", "blockquote", "list"] })

  // 2. 行内公式：$ ... $ 或 \( ... \)（兼容 AI 常见的 \(...\) 输出）
  md.inline.ruler.before("escape", "math_inline_paren", (state, silent) => {
    const start = state.pos
    if (state.src.slice(start, start + 2) !== "\\(") return false
    const end = state.src.indexOf("\\)", start + 2)
    if (end === -1) return false
    const content = state.src.slice(start + 2, end)
    if (!content.trim() || content.includes("\n")) return false
    if (!silent) {
      const token = state.push("math_inline", "math", 0)
      token.content = content.trim()
    }
    state.pos = end + 2
    return true
  })

  md.inline.ruler.after("escape", "math_inline", (state, silent) => {
    const start = state.pos
    if (state.src.charCodeAt(start) !== 0x24 /* $ */) return false
    if (state.src.charCodeAt(start + 1) === 0x24 /* $$ */) return false
    const openCheck = isValidInlineMathDelimiter(state.src, start)
    if (!openCheck.canOpen) return false

    let matchPos = start + 1
    while ((matchPos = state.src.indexOf("$", matchPos)) !== -1) {
      // 跳过转义的 \$
      let backslashes = 0
      let p = matchPos - 1
      while (p >= start && state.src.charCodeAt(p) === 0x5c) {
        backslashes += 1
        p -= 1
      }
      if (backslashes % 2 === 1) {
        matchPos += 1
        continue
      }
      // 不能跨行
      if (state.src.slice(start + 1, matchPos).includes("\n")) return false

      const closeCheck = isValidInlineMathDelimiter(state.src, matchPos)
      if (!closeCheck.canClose) {
        matchPos += 1
        continue
      }

      const content = state.src.slice(start + 1, matchPos)
      if (!content.trim()) return false
      // 防货币金额误判：例如 "$100 到 $200" 中 content 为 "100 到 "
      if (/^\d+(?:\.\d+)?\s/.test(content)) return false

      if (!silent) {
        const token = state.push("math_inline", "math", 0)
        token.content = content
      }
      state.pos = matchPos + 1
      return true
    }
    return false
  })

  // 3. 原生下标：t~w~ → t<sub>w</sub>（跳过 ~~删除线~~）
  md.inline.ruler.after("math_inline", "sub_inline", (state, silent) => {
    const start = state.pos
    if (state.src.charCodeAt(start) !== 0x7e /* ~ */) return false
    if (state.src.charCodeAt(start + 1) === 0x7e /* ~~ */) return false

    const end = state.src.indexOf("~", start + 1)
    if (end === -1 || end === start + 1) return false
    if (state.src.charCodeAt(end + 1) === 0x7e) return false
    const content = state.src.slice(start + 1, end)
    if (/[\s\n~]/.test(content) || content.length > 32) return false

    if (!silent) {
      const open = state.push("sub_open", "sub", 1)
      open.markup = "~"
      const text = state.push("text", "", 0)
      text.content = content
      const close = state.push("sub_close", "sub", -1)
      close.markup = "~"
    }
    state.pos = end + 1
    return true
  })

  // 4. 原生上标：m^2^ → m<sup>2</sup>
  md.inline.ruler.after("sub_inline", "sup_inline", (state, silent) => {
    const start = state.pos
    if (state.src.charCodeAt(start) !== 0x5e /* ^ */) return false
    if (state.src.charCodeAt(start + 1) === 0x5e) return false

    const end = state.src.indexOf("^", start + 1)
    if (end === -1 || end === start + 1) return false
    const content = state.src.slice(start + 1, end)
    if (/[\s\n^]/.test(content) || content.length > 32) return false

    if (!silent) {
      const open = state.push("sup_open", "sup", 1)
      open.markup = "^"
      const text = state.push("text", "", 0)
      text.content = content
      const close = state.push("sup_close", "sup", -1)
      close.markup = "^"
    }
    state.pos = end + 1
    return true
  })

  md.renderer.rules.math_inline = (tokens, idx) => renderLatexToWechatSvg(tokens[idx].content, false)
  md.renderer.rules.math_block = (tokens, idx) => renderLatexToWechatSvg(tokens[idx].content, true)
}
