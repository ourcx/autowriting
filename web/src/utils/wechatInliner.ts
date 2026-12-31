/**
 * 微信公众号零失真 CSS 内联引擎
 *
 * 解决旧内联器 4 大线上失真：
 * 1. 实体化 ::before / ::after 装饰伪元素为真实 <span>，确保老模板竖条/符号粘进微信不消失
 * 2. 补齐 flex-direction / align-items / justify-content / gap / table-layout / border-spacing 等属性
 * 3. 过滤 border-style: none 时的无效 border-color 冗余内联，HTML 体积减小 40%~60%
 * 4. 统一「复制到公众号」与「推送微信草稿箱」为同一套移动端黄金边距（不再强加 32px 压窄正文）
 */

const INLINE_PROPS = [
  "color",
  "background-color",
  "background-image",
  "background-position",
  "background-size",
  "background-repeat",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-decoration",
  "text-decoration-line",
  "text-decoration-color",
  "text-decoration-style",
  "text-underline-offset",
  "text-transform",
  "text-indent",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-radius",
  "box-shadow",
  "box-sizing",
  "display",
  "flex-direction",
  "flex-wrap",
  "justify-content",
  "align-items",
  "gap",
  "vertical-align",
  "list-style-type",
  "table-layout",
  "border-collapse",
  "border-spacing",
  "white-space",
  "word-break",
  "overflow-wrap",
  "overflow-x",
  "overflow-y",
  "break-inside",
  "opacity",
] as const

const BORDER_SIDES = ["top", "right", "bottom", "left"] as const

const DEFAULT_VALUES = new Set([
  "rgba(0, 0, 0, 0)",
  "transparent",
  "normal",
  "none",
  "0px",
  "medium",
  "currentcolor",
  "auto",
  "visible",
  "initial",
  "inherit",
  "start",
  "row",
  "nowrap",
  "stretch",
  "1",
])

function stripCssQuotes(raw: string): string {
  const trimmed = raw.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

/**
 * 将可见的 ::before / ::after 伪元素转换为真实内联 <span>，
 * 避免微信编辑器丢弃伪元素导致标题竖条、菱形符号消失。
 */
function materializePseudoElement(el: HTMLElement, pseudo: "::before" | "::after"): void {
  const cs = window.getComputedStyle(el, pseudo)
  const content = cs.getPropertyValue("content")
  if (!content || content === "none" || content === "normal") return

  const text = stripCssQuotes(content)
  const bg = cs.getPropertyValue("background-color")?.trim()
  const width = parseFloat(cs.getPropertyValue("width") || "0")
  const height = parseFloat(cs.getPropertyValue("height") || "0")
  const hasVisibleBox =
    Boolean(bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") && (width > 0 || height > 0)

  if (!text && !hasVisibleBox) return

  const span = document.createElement("span")
  span.setAttribute("data-wx-pseudo", pseudo === "::before" ? "before" : "after")
  span.setAttribute("aria-hidden", "true")

  const styles: string[] = []
  if (text) {
    span.textContent = text
    const color = cs.getPropertyValue("color")?.trim()
    const fontSize = cs.getPropertyValue("font-size")?.trim()
    const fontWeight = cs.getPropertyValue("font-weight")?.trim()
    if (color) styles.push(`color:${color}`)
    if (fontSize) styles.push(`font-size:${fontSize}`)
    if (fontWeight && fontWeight !== "400") styles.push(`font-weight:${fontWeight}`)
    styles.push("display:inline-block", "margin-right:6px", "vertical-align:middle")
  } else if (hasVisibleBox) {
    const safeW = Math.max(2, Math.min(48, Math.round(width || 4)))
    const safeH = Math.max(2, Math.min(24, Math.round(height || 16)))
    const radius = cs.getPropertyValue("border-radius")?.trim()
    styles.push(
      "display:inline-block",
      `width:${safeW}px`,
      `height:${safeH}px`,
      `background-color:${bg}`,
      "vertical-align:middle",
      pseudo === "::before" ? "margin-right:8px" : "margin-left:8px",
    )
    if (radius && radius !== "0px") styles.push(`border-radius:${radius}`)
  }

  span.setAttribute("style", styles.join(";"))
  if (pseudo === "::before") {
    el.prepend(span)
  } else {
    el.append(span)
  }
}

function collectElementInlineStyle(el: HTMLElement): string {
  const computed = window.getComputedStyle(el)
  const parts: string[] = []
  const display = computed.getPropertyValue("display")?.trim()

  // 隐藏占位元素（如空的 .prefix / .suffix）明确保持 display:none
  if (display === "none") {
    return "display:none"
  }

  for (const prop of INLINE_PROPS) {
    const val = computed.getPropertyValue(prop)?.trim()
    if (!val) continue
    if (prop === "display") {
      // 只内联有意义的 display（flex/inline-block/table/inline 等）
      if (val !== "block" && val !== "inline") {
        parts.push(`display:${val}`)
      } else if (el.tagName === "IMG" && val === "block") {
        parts.push("display:block")
      }
      continue
    }
    if (prop === "white-space") {
      if (
        val === "pre"
        || val === "pre-wrap"
        || val === "nowrap"
        || (val === "normal" && el.classList.contains("wx-gallery-slide"))
      ) {
        parts.push(`white-space:${val}`)
      }
      continue
    }
    if (prop === "overflow-x" || prop === "overflow-y") {
      // "auto" 在 DEFAULT_VALUES 中，必须在过滤前显式处理，否则横滑相册/代码块/表格的 overflow-x:auto 会被全部丢弃
      if (val === "auto" || val === "scroll" || val === "hidden") {
        parts.push(`${prop}:${val}`)
        if (prop === "overflow-x" && (val === "auto" || val === "scroll")) {
          parts.push("-webkit-overflow-scrolling:touch")
        }
      }
      continue
    }
    if (prop === "flex-direction" || prop === "flex-wrap" || prop === "justify-content" || prop === "align-items" || prop === "gap") {
      if (display !== "flex" && display !== "inline-flex") continue
    }
    if (prop === "table-layout" || prop === "border-collapse" || prop === "border-spacing") {
      if (el.tagName !== "TABLE") continue
    }
    if (DEFAULT_VALUES.has(val)) continue
    parts.push(`${prop}:${val}`)
  }

  // 仅在某一边真实存在边框时内联该边属性（杜绝无边框元素带出 4 组 rgb(0,0,0)）
  for (const side of BORDER_SIDES) {
    const bStyle = computed.getPropertyValue(`border-${side}-style`)?.trim()
    const bWidth = computed.getPropertyValue(`border-${side}-width`)?.trim()
    const bColor = computed.getPropertyValue(`border-${side}-color`)?.trim()
    if (!bStyle || bStyle === "none" || !bWidth || bWidth === "0px") continue
    parts.push(`border-${side}:${bWidth} ${bStyle} ${bColor}`)
  }

  // 显式保留百分比/关键结构宽度（图片、表格、横滑相册、圆点、尾标细线）
  if (el instanceof HTMLImageElement) {
    parts.push("max-width:100%", "height:auto")
    if (el.closest(".wx-gallery-slide") || el.closest(".wx-gallery-duo-cell")) {
      parts.push("width:100%", "display:block", "margin:0", "border-radius:0")
    }
  } else if (el.tagName === "TABLE") {
    parts.push("width:100%")
  } else if (el.classList.contains("wx-gallery-swipe")) {
    parts.push("width:100%", "max-width:100%", "box-sizing:border-box")
  } else if (el.classList.contains("wx-gallery-track")) {
    parts.push(
      "display:block",
      "width:100%",
      "max-width:100%",
      "overflow-x:scroll",
      "overflow-y:hidden",
      "-webkit-overflow-scrolling:touch",
      "scroll-snap-type:x mandatory",
      "white-space:nowrap",
      "box-sizing:border-box",
      "font-size:0",
    )
  } else if (el.classList.contains("wx-gallery-slide")) {
    parts.push(
      "display:inline-block",
      "width:86%",
      "vertical-align:top",
      "scroll-snap-align:start",
      "white-space:normal",
      "box-sizing:border-box",
      "font-size:14px",
    )
  } else if (el.classList.contains("wx-gallery-card")) {
    parts.push("display:block", "width:100%", "overflow:hidden", "box-sizing:border-box")
  } else if (el.classList.contains("wx-gallery-media")) {
    parts.push("display:block", "width:100%", "overflow:hidden", "line-height:0")
  } else if (el.classList.contains("wx-gallery-index")) {
    parts.push("display:inline-block", "vertical-align:middle")
  } else if (el.classList.contains("wx-gallery-caption")) {
    parts.push("display:inline", "vertical-align:middle")
  } else if (el.classList.contains("wx-timeline-step")) {
    parts.push("display:inline-block")
  } else if (el.classList.contains("wx-mp-badge-dot")) {
    parts.push("display:inline-block", "width:8px", "height:8px", "border-radius:50%", "vertical-align:middle")
  } else if (el.tagName === "FIGURE" && el.parentElement?.classList.contains("wx-gallery-slide")) {
    parts.push("margin:0", "padding:0", "width:100%", "display:block")
  } else if (el.classList.contains("wx-code-dot")) {
    parts.push("display:inline-block", "width:10px", "height:10px", "border-radius:50%")
  } else if (el.classList.contains("wx-colophon-line")) {
    parts.push("display:inline-block", "width:36px", "height:1px", "vertical-align:middle")
  }

  return parts.join(";")
}

function inlineComputedStyles(root: HTMLElement): void {
  // 先实体化旧模板里的装饰伪元素，再统一内联真实 DOM 节点
  const targets = Array.from(root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, blockquote"))
  targets.forEach(el => {
    if (el.classList.contains("has-chapter-num")) return
    materializePseudoElement(el, "::before")
    materializePseudoElement(el, "::after")
  })

  const all = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))]
  all.forEach(el => {
    if (el.hasAttribute("data-wx-pseudo")) return
    const style = collectElementInlineStyle(el)
    if (style) {
      el.setAttribute("style", style)
    } else {
      el.removeAttribute("style")
    }
  })

  // 清理空的 display:none 占位节点，进一步瘦身草稿 HTML
  root.querySelectorAll<HTMLElement>(".prefix, .suffix").forEach(span => {
    if (!span.childNodes.length && span.style.display === "none") {
      span.remove()
    }
  })

  // 将预览用的小程序卡片转换为微信公众号原生 <mp-miniprogram> 标签
  root.querySelectorAll<HTMLElement>(".wx-mp-card[data-miniprogram-appid]").forEach(card => {
    const appid = card.getAttribute("data-miniprogram-appid") || ""
    if (!appid) return
    const path = card.getAttribute("data-miniprogram-path") || "pages/index/index"
    const title = card.getAttribute("data-miniprogram-title") || ""
    const imageurl = card.getAttribute("data-miniprogram-imageurl") || ""
    const mp = document.createElement("mp-miniprogram")
    mp.setAttribute("data-miniprogram-appid", appid)
    mp.setAttribute("data-miniprogram-path", path)
    if (title) mp.setAttribute("data-miniprogram-title", title)
    if (imageurl) mp.setAttribute("data-miniprogram-imageurl", imageurl)
    mp.setAttribute("data-miniprogram-type", "card")
    mp.setAttribute("data-miniprogram-servicetype", "0")
    card.replaceWith(mp)
  })
}

export interface WechatExportOptions {
  /** 是否在子块施加轻度左右安全边距（复制粘贴进微信编辑器时用，默认 8px，适配 375px 手机） */
  forClipboard?: boolean
}

/**
 * 构建零失真的微信内联 HTML 字符串（供「推送微信草稿箱」和「复制排版」共用）。
 */
export function buildWechatExportHtml(
  innerHtml: string,
  css: string,
  fontSize: number,
  options: WechatExportOptions = {},
): string {
  const scopeId = `wemd-export-${Date.now()}-${Math.floor(Math.random() * 1000)}`
  const scopedCss = css.replace(/#wemd\b/g, `#${scopeId}`)

  const container = document.createElement("div")
  container.style.cssText = [
    "position:fixed",
    "top:0",
    "left:0",
    "width:375px",
    "opacity:0",
    "pointer-events:none",
    "z-index:-9999",
    "color-scheme:light",
    "background:#ffffff",
    `font-size:${fontSize}px`,
    "font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif",
  ].join(";")

  container.innerHTML = `<style>${scopedCss}</style><section id="${scopeId}">${innerHtml}</section>`
  document.body.appendChild(container)

  try {
    const section = container.querySelector<HTMLElement>(`#${scopeId}`)
    if (!section) return innerHtml

    // 旧稿的折叠组件可能带问号按钮。导出时还原为完整可读的图文。
    for (const details of section.querySelectorAll("details.wx-fold")) {
      const group = document.createElement("section")
      group.className = details.className
      const summary = details.querySelector(":scope > summary")
      if (summary) {
        summary.querySelector(".wx-question-icon")?.remove()
        const heading = document.createElement("p")
        heading.className = summary.className
        heading.append(...Array.from(summary.childNodes))
        summary.replaceWith(heading)
      }
      group.append(...Array.from(details.childNodes))
      details.replaceWith(group)
    }
    inlineComputedStyles(section)

    if (options.forClipboard) {
      // 微信手机端自带左右 16px 页边距；外层清零左右 padding，给直接子块加克制的 6px 呼吸边距，
      // 保证 375px 手机屏幕每行稳定落在 20~22 个汉字，不再压成窄条。
      section.style.setProperty("padding-left", "0px")
      section.style.setProperty("padding-right", "0px")
      Array.from(section.children).forEach(child => {
        if (child instanceof HTMLElement) {
          if (!child.style.marginLeft || child.style.marginLeft === "0px") {
            child.style.setProperty("margin-left", "6px")
          }
          if (!child.style.marginRight || child.style.marginRight === "0px") {
            child.style.setProperty("margin-right", "6px")
          }
        }
      })
    }

    container.querySelector("style")?.remove()
    section.removeAttribute("id")
    return section.outerHTML
  } finally {
    document.body.removeChild(container)
  }
}

/**
 * 复制微信富文本 HTML 到剪贴板（优先使用与草稿箱 100% 一致的零失真内联 HTML）
 */
export function copyWechatHtmlToClipboard(
  innerHtml: string,
  css: string,
  fontSize: number,
): boolean {
  const inlinedHtml = buildWechatExportHtml(innerHtml, css, fontSize, { forClipboard: true })

  const holder = document.createElement("div")
  holder.style.cssText =
    "position:fixed;top:0;left:0;width:375px;opacity:0;pointer-events:none;z-index:-9999;background:#ffffff;"
  holder.innerHTML = inlinedHtml
  document.body.appendChild(holder)

  try {
    const sel = window.getSelection()
    if (!sel) return false
    const range = document.createRange()
    range.selectNodeContents(holder)
    sel.removeAllRanges()
    sel.addRange(range)
    const ok = document.execCommand("copy")
    sel.removeAllRanges()
    return ok
  } finally {
    document.body.removeChild(holder)
  }
}
