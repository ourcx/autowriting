/**
 * Markdown 图表渲染与微信 2× 高清 PNG 栅格化引擎
 *
 * 支持两种在 Markdown 中直接书写的图表语法：
 * 1. ```mermaid  — 动态加载 mermaid 渲染流程图、架构图、时序图、甘特图等，自动套用当前刊物主题色
 * 2. ```chart    — 内置零依赖声明式数据图（横向柱状对比图 / 时间线），天然适配 375px 手机宽度
 *
 * 导出到微信（复制排版 / 推送草稿箱）时，自动将所有 SVG 图表栅格化为 2× Retina PNG，
 * 并通过现有图片上传接口托管，确保微信实机 100% 高清显示不变形。
 */

interface ChartRow {
  label: string
  value: number
  displayValue: string
  note?: string
}

interface ParsedChartSpec {
  type: "bar" | "timeline"
  title: string
  unit: string
  rows: ChartRow[]
  events: Array<{ time: string; title: string; detail: string }>
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function parseChartDsl(source: string): ParsedChartSpec {
  const lines = source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(l => l.trim())
    .filter(Boolean)

  let type: "bar" | "timeline" = "bar"
  let title = ""
  let unit = ""
  const rows: ChartRow[] = []
  const events: Array<{ time: string; title: string; detail: string }> = []

  for (const line of lines) {
    const meta = /^(type|title|unit)\s*[:：]\s*(.+)$/i.exec(line)
    if (meta) {
      const k = meta[1].toLowerCase()
      const v = meta[2].trim()
      if (k === "type") type = v.toLowerCase() === "timeline" ? "timeline" : "bar"
      if (k === "title") title = v
      if (k === "unit") unit = v
      continue
    }

    const parts = line.split(/\s*[|｜]\s*/).map(s => s.trim()).filter(Boolean)
    if (parts.length < 2) continue

    if (type === "timeline") {
      events.push({ time: parts[0], title: parts[1], detail: parts[2] || "" })
    } else {
      const numMatch = parts[1].replace(/,/g, "").match(/-?\d+(?:\.\d+)?/)
      const num = numMatch ? Number(numMatch[0]) : 0
      rows.push({
        label: parts[0],
        value: Number.isFinite(num) ? Math.max(0, num) : 0,
        displayValue: parts[1],
        note: parts[2],
      })
    }
  }

  return { type, title, unit, rows, events }
}

/** 生成与当前刊物主题色一致的高清声明式 SVG 数据图（无需第三方库） */
export function renderDeclarativeChartSvg(source: string, accentColor = "#065f46"): string {
  const spec = parseChartDsl(source)
  const accent = /^#[0-9a-f]{3,8}$/i.test(accentColor) ? accentColor : "#065f46"
  const W = 680

  if (spec.type === "timeline" && spec.events.length > 0) {
    const items = spec.events.slice(0, 8)
    const rowH = 68
    const topPad = spec.title ? 64 : 28
    const H = topPad + items.length * rowH + 24
    const body = items
      .map((ev, idx) => {
        const y = topPad + idx * rowH
        const lineEnd = idx < items.length - 1 ? `<line x1="118" y1="${y + 18}" x2="118" y2="${y + rowH + 2}" stroke="#d6d6ce" stroke-width="2" />` : ""
        return `
          ${lineEnd}
          <text x="98" y="${y + 14}" text-anchor="end" font-size="13" font-weight="700" fill="${accent}" font-family="-apple-system,PingFang SC,sans-serif">${escapeXml(ev.time.slice(0, 12))}</text>
          <circle cx="118" cy="${y + 10}" r="6" fill="${accent}" />
          <circle cx="118" cy="${y + 10}" r="2.5" fill="#ffffff" />
          <text x="142" y="${y + 14}" font-size="15" font-weight="700" fill="#161614" font-family="-apple-system,PingFang SC,sans-serif">${escapeXml(ev.title.slice(0, 32))}</text>
          ${ev.detail ? `<text x="142" y="${y + 36}" font-size="13" fill="#62625b" font-family="-apple-system,PingFang SC,sans-serif">${escapeXml(ev.detail.slice(0, 40))}</text>` : ""}
        `
      })
      .join("")

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="max-width:100%;height:auto;display:block;">
      <rect x="0" y="0" width="${W}" height="${H}" rx="12" fill="#faf9f6" stroke="#e6e6e0" stroke-width="1.5" />
      ${spec.title ? `<text x="28" y="38" font-size="17" font-weight="700" fill="#161614" font-family="-apple-system,PingFang SC,sans-serif">${escapeXml(spec.title)}</text>` : ""}
      ${body}
    </svg>`
  }

  const rows = spec.rows.slice(0, 10)
  const maxVal = Math.max(1, ...rows.map(r => r.value))
  const rowH = 52
  const topPad = spec.title ? 66 : 28
  const H = topPad + Math.max(1, rows.length) * rowH + 26
  const barX = 160
  const barMaxW = 390

  const bars = rows
    .map((r, idx) => {
      const y = topPad + idx * rowH
      const w = Math.max(8, Math.round((r.value / maxVal) * barMaxW))
      const isTop = r.value === maxVal
      const fill = isTop ? accent : `${accent}99`
      return `
        <text x="26" y="${y + 20}" font-size="14" font-weight="${isTop ? "700" : "500"}" fill="#2b2b28" font-family="-apple-system,PingFang SC,sans-serif">${escapeXml(r.label.slice(0, 10))}</text>
        <rect x="${barX}" y="${y + 4}" width="${barMaxW}" height="24" rx="6" fill="#efefea" />
        <rect x="${barX}" y="${y + 4}" width="${w}" height="24" rx="6" fill="${fill}" />
        <text x="${barX + barMaxW + 14}" y="${y + 21}" font-size="14" font-weight="700" fill="${isTop ? accent : "#363632"}" font-family="-apple-system,PingFang SC,sans-serif">${escapeXml(r.displayValue)}${spec.unit ? escapeXml(spec.unit) : ""}</text>
        ${r.note ? `<text x="${barX}" y="${y + 42}" font-size="11.5" fill="#7a7a72" font-family="-apple-system,PingFang SC,sans-serif">${escapeXml(r.note.slice(0, 36))}</text>` : ""}
      `
    })
    .join("")

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="max-width:100%;height:auto;display:block;">
    <rect x="0" y="0" width="${W}" height="${H}" rx="12" fill="#faf9f6" stroke="#e6e6e0" stroke-width="1.5" />
    ${spec.title ? `<text x="26" y="38" font-size="17" font-weight="700" fill="#161614" font-family="-apple-system,PingFang SC,sans-serif">${escapeXml(spec.title)}</text>` : ""}
    ${bars}
  </svg>`
}

let mermaidLoaderPromise: Promise<typeof import("mermaid")["default"]> | null = null
let mermaidRenderCounter = 0

async function getMermaid(accentColor: string) {
  if (!mermaidLoaderPromise) {
    mermaidLoaderPromise = import("mermaid").then(mod => mod.default)
  }
  const mermaid = await mermaidLoaderPromise
  const accent = /^#[0-9a-f]{3,8}$/i.test(accentColor) ? accentColor : "#065f46"
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif',
    themeVariables: {
      primaryColor: "#f8f8f6",
      primaryTextColor: "#161614",
      primaryBorderColor: accent,
      lineColor: accent,
      secondaryColor: "#f2f2ef",
      tertiaryColor: "#ffffff",
      mainBkg: "#ffffff",
      nodeBorder: accent,
      clusterBkg: "#faf9f6",
      clusterBorder: "#d6d6ce",
      titleColor: "#161614",
      edgeLabelBackground: "#ffffff",
      fontSize: "14px",
    },
  })
  return mermaid
}

export async function renderDiagramToSvg(
  kind: "mermaid" | "chart",
  source: string,
  accentColor = "#065f46",
): Promise<string> {
  if (kind === "chart") {
    return renderDeclarativeChartSvg(source, accentColor)
  }
  const mermaid = await getMermaid(accentColor)
  mermaidRenderCounter += 1
  const id = `dashy-mmd-${Date.now()}-${mermaidRenderCounter}`
  const { svg } = await mermaid.render(id, source.trim())
  return svg
}

/** 将 SVG 字符串转为 2× 高清 PNG Data URL（用于微信零失真图床上传） */
export async function svgStringToRetinaPngDataUrl(svgString: string, scale = 2): Promise<string> {
  const parser = new DOMParser()
  const doc = parser.parseFromString(svgString, "image/svg+xml")
  const svgEl = doc.querySelector("svg")
  if (!svgEl) throw new Error("无效 SVG 图表")

  if (!svgEl.getAttribute("xmlns")) {
    svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  }

  let width = parseFloat(svgEl.getAttribute("width") || "0")
  let height = parseFloat(svgEl.getAttribute("height") || "0")
  const viewBox = svgEl.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number)
  if ((!width || !height) && viewBox && viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
    width = viewBox[2]
    height = viewBox[3]
  }
  width = Math.max(320, Math.min(1400, Math.round(width || 680)))
  height = Math.max(160, Math.min(2000, Math.round(height || 380)))
  svgEl.setAttribute("width", String(width))
  svgEl.setAttribute("height", String(height))

  const serialized = new XMLSerializer().serializeToString(svgEl)
  const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`

  const img = new Image()
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error("SVG 转 PNG 加载失败"))
    img.src = encoded
  })

  const pad = 16
  const canvas = document.createElement("canvas")
  canvas.width = (width + pad * 2) * scale
  canvas.height = (height + pad * 2) * scale
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("浏览器不支持 Canvas 2D 栅格化")

  ctx.scale(scale, scale)
  ctx.fillStyle = "#ffffff"
  ctx.fillRect(0, 0, width + pad * 2, height + pad * 2)
  ctx.drawImage(img, pad, pad, width, height)
  return canvas.toDataURL("image/png")
}

/**
 * 渲染预览容器内所有 `.wx-diagram-block` 占位节点为实时主题配色 SVG。
 */
export async function hydrateWechatDiagramsInContainer(
  container: HTMLElement,
  accentColor: string,
): Promise<void> {
  const blocks = Array.from(container.querySelectorAll<HTMLElement>(".wx-diagram-block"))
  for (const block of blocks) {
    const kind = block.getAttribute("data-diagram-kind") === "chart" ? "chart" : "mermaid"
    const encoded = block.getAttribute("data-diagram-source") || ""
    const source = decodeURIComponent(encoded)
    if (!source.trim()) continue
    const stage = block.querySelector<HTMLElement>(".wx-diagram-stage")
    if (!stage) continue
    try {
      const svg = await renderDiagramToSvg(kind, source, accentColor)
      stage.innerHTML = svg
      block.setAttribute("data-diagram-rendered", "true")
    } catch {
      stage.innerHTML = `<pre class="wx-diagram-fallback">${escapeXml(source)}</pre>`
    }
  }
}

/**
 * 导出前将 HTML 中所有 Mermaid / Chart 图表自动栅格化为 2× 高清 PNG，
 * 若提供 uploadFn 则上传为可访问 URL（微信草稿箱推送时自动转存微信图床），否则回退 base64 PNG。
 */
export async function rasterizeWechatDiagramsInHtml(
  innerHtml: string,
  accentColor: string,
  uploadFn?: (base64DataUrl: string, filename: string) => Promise<string>,
): Promise<{ html: string; convertedCount: number }> {
  if (!innerHtml.includes("wx-diagram-block")) {
    return { html: innerHtml, convertedCount: 0 }
  }
  const doc = new DOMParser().parseFromString(`<section id="wx-diag-root">${innerHtml}</section>`, "text/html")
  const root = doc.querySelector<HTMLElement>("#wx-diag-root")
  if (!root) return { html: innerHtml, convertedCount: 0 }

  const blocks = Array.from(root.querySelectorAll<HTMLElement>(".wx-diagram-block"))
  let convertedCount = 0

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]
    const kind = block.getAttribute("data-diagram-kind") === "chart" ? "chart" : "mermaid"
    const source = decodeURIComponent(block.getAttribute("data-diagram-source") || "")
    if (!source.trim()) continue

    try {
      const svg = await renderDiagramToSvg(kind, source, accentColor)
      const dataUrl = await svgStringToRetinaPngDataUrl(svg, 2)
      let finalSrc = dataUrl
      if (uploadFn) {
        try {
          finalSrc = await uploadFn(dataUrl, `dashy-${kind}-${Date.now()}-${i + 1}.png`)
        } catch {
          finalSrc = dataUrl
        }
      }

      const fig = doc.createElement("figure")
      const img = doc.createElement("img")
      img.src = finalSrc
      img.alt = kind === "mermaid" ? "流程图信息图" : "数据对比信息图"
      const cap = doc.createElement("figcaption")
      cap.textContent = kind === "mermaid" ? "流程图 · Dashy 刊物信息图" : "数据图 · Dashy 刊物信息图"
      fig.append(img, cap)
      block.replaceWith(fig)
      convertedCount += 1
    } catch {
      // 单个图表失败时保留原代码块回退，不阻断整篇推送
    }
  }

  return { html: root.innerHTML, convertedCount }
}
