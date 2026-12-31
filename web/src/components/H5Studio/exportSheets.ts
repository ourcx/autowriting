import html2canvas from "html2canvas"
import JSZip from "jszip"
import { SHEET_WIDTH } from "./sliceLayout"

const SCALE = 3
const TARGET_HEIGHT = 800
const MAX_BYTES = 1_000_000

// 长章节先按块间空隙切；超长自然段再按行间空隙切，图、字和表格行都不能跨切口。
function sheetEdges(sheet: HTMLElement): number[] {
  const bounds = sheet.getBoundingClientRect()
  const height = Math.ceil(bounds.height)
  if (height <= TARGET_HEIGHT) return [0, height]
  const occupied: [number, number][] = []
  const addRect = (rect: DOMRect) => {
    if (rect.width && rect.height) occupied.push([Math.floor(rect.top - bounds.top), Math.ceil(rect.bottom - bounds.top)])
  }
  const doc = sheet.ownerDocument
  const walker = doc.createTreeWalker(sheet, NodeFilter.SHOW_TEXT)
  const range = doc.createRange()
  while (walker.nextNode()) {
    if (!walker.currentNode.textContent?.trim()) continue
    range.selectNodeContents(walker.currentNode)
    Array.from(range.getClientRects()).forEach(addRect)
  }
  sheet.querySelectorAll("img,svg,tr").forEach(el => addRect(el.getBoundingClientRect()))
  // 小标题至少与下一块的第一行同页。
  sheet.querySelectorAll("h1,h2,h3,h4").forEach(heading => {
    const next = heading.nextElementSibling
    if (!next) return
    const text = doc.createTreeWalker(next, NodeFilter.SHOW_TEXT).nextNode()
    if (text?.textContent?.length) {
      range.setStart(text, 0)
      range.setEnd(text, 1)
      occupied.push([Math.floor(heading.getBoundingClientRect().top - bounds.top), Math.ceil(range.getBoundingClientRect().bottom - bounds.top)])
    }
  })
  const lines: [number, number][] = []
  for (const [top, bottom] of occupied.sort((a, b) => a[0] - b[0])) {
    const prev = lines[lines.length - 1]
    if (prev && top <= prev[1]) prev[1] = Math.max(prev[1], bottom)
    else lines.push([top, bottom])
  }
  const gaps = lines.slice(1).map(([top], i) => Math.round((lines[i][1] + top) / 2))
  const blocks = [...sheet.children].slice(1).map(el => Math.floor(el.getBoundingClientRect().top - bounds.top))
    .filter(y => !lines.some(([top, bottom]) => top <= y && y <= bottom))
  const edges = [0]
  let y = 0
  while (height - y > TARGET_HEIGHT) {
    const limit = y + TARGET_HEIGHT
    const best = blocks.filter(cut => cut > y + TARGET_HEIGHT / 2 && cut <= limit).pop()
      ?? gaps.filter(cut => cut > y && cut <= limit).pop()
      ?? gaps.find(cut => cut > limit)
    if (best === undefined) break
    edges.push(best)
    y = best
  }
  edges.push(height)
  return edges
}

function encode(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob)
    else reject(new Error("此设备无法导出这张图片"))
  }, type, quality))
}

async function encodeSheet(canvas: HTMLCanvasElement) {
  const png = await encode(canvas, "image/png")
  if (png.size < MAX_BYTES) return { blob: png, ext: "png" }
  for (const quality of [0.92, 0.82, 0.7, 0.58]) {
    const jpg = await encode(canvas, "image/jpeg", quality)
    if (jpg.size < MAX_BYTES) return { blob: jpg, ext: "jpg" }
  }
  throw new Error("单张配图过大，请把该图分开后重试")
}

// 部分移动浏览器的 DOM 转图会跳过 SVG。按实际显示尺寸先烘成透明 PNG，保留 HTML 中的定位和旋转。
async function bakeVectorArt(doc: Document) {
  const svgNS = "http://www.w3.org/2000/svg"
  async function pngFor(src: string, width: number, height: number) {
    const image = new Image()
    image.crossOrigin = "anonymous"
    image.src = src
    await image.decode()
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.ceil(width * SCALE))
    canvas.height = Math.max(1, Math.ceil(height * SCALE))
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("无法绘制图版插画")
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL("image/png")
  }
  for (const img of Array.from(doc.images)) {
    if (!/^data:image\/svg\+xml[;,]/i.test(img.currentSrc || img.src) && !/\.svg(?:$|[?#])/i.test(img.src)) continue
    const style = doc.defaultView?.getComputedStyle(img)
    const displayWidth = style?.width
    const displayHeight = style?.height
    const ratio = img.naturalWidth / img.naturalHeight
    const width = Math.max(1, img.offsetWidth, img.offsetHeight * ratio)
    if (displayWidth && displayHeight) {
      img.style.width = displayWidth
      img.style.height = displayHeight
    }
    const vector = img.currentSrc || img.src
    img.removeAttribute("srcset")
    img.src = await pngFor(vector, width, width / ratio)
    await img.decode()
  }
  for (const svg of doc.querySelectorAll("svg")) {
    const rect = svg.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    const clone = svg.cloneNode(true) as SVGElement
    clone.setAttribute("xmlns", svgNS)
    clone.setAttribute("width", String(rect.width))
    clone.setAttribute("height", String(rect.height))
    const originals = [svg, ...svg.querySelectorAll("*")]
    const copies = [clone, ...clone.querySelectorAll("*")]
    originals.forEach((node, i) => {
      const cs = doc.defaultView?.getComputedStyle(node)
      if (!cs) return
      for (const prop of ["fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "color", "font-size", "font-family"]) {
        copies[i].setAttribute(prop, cs.getPropertyValue(prop))
      }
    })
    const uri = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(clone))
    const img = doc.createElement("img")
    img.src = await pngFor(uri, rect.width, rect.height)
    img.alt = svg.getAttribute("aria-label") || svg.querySelector("title")?.textContent || ""
    img.className = svg.getAttribute("class") || ""
    const computed = doc.defaultView?.getComputedStyle(svg)
    if (computed) {
      for (const prop of ["width", "height", "display", "vertical-align", "position", "top", "left", "right", "bottom", "margin", "transform", "transform-origin", "opacity", "z-index"]) {
        img.style.setProperty(prop, computed.getPropertyValue(prop))
      }
    }
    svg.replaceWith(img)
    await img.decode()
  }
}

// 离屏预览中的配图必须真的可绘制，避免跨域图片被画图库静默略过。
async function loadSheetDocument(frame: HTMLIFrameElement, html: string, signal: AbortSignal) {
  const source = new DOMParser().parseFromString(html, "text/html")
  for (const img of source.images) {
    if (!img.src.startsWith("data:")) img.crossOrigin = "anonymous"
    img.loading = "eager"
  }
  const loaded = new Promise<void>(resolve => { frame.onload = () => resolve() })
  frame.srcdoc = source.documentElement.outerHTML
  document.body.append(frame)
  await loaded
  signal.throwIfAborted()
  const doc = frame.contentDocument
  if (!doc) throw new Error("无法打开切片预览")
  await doc.fonts.ready
  await Promise.all(Array.from(doc.images, async img => {
    try { await img.decode() }
    catch { throw new Error(`配图「${img.alt || "正文图片"}」无法导出，请先将原图上传到工作台`) }
  }))
  await bakeVectorArt(doc)
  return doc
}

export async function renderWechatSheets(html: string, signal: AbortSignal): Promise<File[]> {
  const frame = document.createElement("iframe")
  frame.setAttribute("sandbox", "allow-same-origin")
  frame.setAttribute("aria-hidden", "true")
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${SHEET_WIDTH}px;height:800px;border:0;pointer-events:none`
  let timer: number | undefined
  let cancel: (() => void) | undefined
  try {
    signal.throwIfAborted()
    const ready = new Promise<never>((_, reject) => {
      cancel = () => reject(new DOMException("导出已取消", "AbortError"))
      signal.addEventListener("abort", cancel, { once: true })
      timer = window.setTimeout(() => reject(new Error("正文配图加载超时，请检查图片后重试")), 30_000)
    })
    const doc = await Promise.race([loadSheetDocument(frame, html, signal), ready])
    window.clearTimeout(timer)
    const files: File[] = []
    for (const sheet of doc.querySelectorAll<HTMLElement>("[data-wechat-slice]")) {
      if (sheet.parentElement?.closest("[data-wechat-slice]")) continue
      const width = Math.ceil(sheet.getBoundingClientRect().width)
      if (!width || !sheet.getBoundingClientRect().height) continue
      const scale = SHEET_WIDTH * SCALE / width
      let background = "white"
      for (let el: HTMLElement | null = sheet; el; el = el.parentElement) {
        const color = doc.defaultView?.getComputedStyle(el).backgroundColor
        if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") { background = color; break }
      }
      const edges = sheetEdges(sheet)
      for (let i = 1; i < edges.length; i++) {
        signal.throwIfAborted()
        const height = edges[i] - edges[i - 1]
        if (height * scale > 16000) throw new Error("一张配图太长，请先将其拆分后再导出")
        const canvas = await html2canvas(sheet, {
          scale, width, height, y: edges[i - 1],
          windowWidth: SHEET_WIDTH, scrollX: 0, scrollY: 0, useCORS: true, logging: false,
          backgroundColor: background,
        })
        const { blob, ext } = await encodeSheet(canvas)
        canvas.width = canvas.height = 0
        signal.throwIfAborted()
        files.push(new File([blob], `微信切片-${String(files.length + 1).padStart(3, "0")}.${ext}`, { type: blob.type }))
      }
    }
    if (!files.length) throw new Error("正文没有可导出的内容")
    return files
  } finally {
    if (cancel) signal.removeEventListener("abort", cancel)
    window.clearTimeout(timer)
    frame.remove()
  }
}

export async function zipWechatSheets(files: File[]): Promise<Blob> {
  const zip = new JSZip()
  for (const file of files) zip.file(file.name, await file.arrayBuffer())
  return zip.generateAsync({ type: "blob" })
}
