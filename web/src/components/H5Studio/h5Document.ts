import { sanitizeHtml } from "../../utils/sanitizeHtml"
import { readH5ArticleImage } from "../../utils/apiHelpers"
import { renderWechatMarkdown } from "../../utils/wechatMarkdown"
import { rasterizeWechatDiagramsInHtml } from "../../utils/wechatDiagrams"
import type { Edition } from "./editions"
import readerCss from "./templates/reader.css?raw"

const paths = {
  news: "M3 5h15v15H5a2 2 0 0 1-2-2z M18 9h3v9a2 2 0 0 1-2 2 M6 9h8 M6 13h3 M11 13h3 M6 16h8",
  compass: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z M16.5 7.5l-3 6-6 3 3-6z",
  frame: "M3 4h18v16H3z M3 16l5-5 4 4 3-3 6 6 M15 9h.1",
  plot: "M3 3v17h18 M6 15l4-5 4 2 5-7 M16 5h3v3",
  checklist: "M3 6l2 2 3-4 M11 6h10 M3 13l2 2 3-4 M11 13h10 M11 20h10",
  letter: "M2 5h20v14H2z M2 5l10 8L22 5",
  pen: "M4 20l1-5L16 4l4 4L9 19z M13 7l4 4 M3 21h12",
  contents: "M9 6h12 M9 12h12 M9 18h12 M3 6h1 M3 12h1 M3 18h1",
  expand: "M14 3h7v7 M21 3l-7 7 M3 14v7h7 M3 21l7-7",
  close: "M5 5l14 14 M19 5L5 19",
}
const icon = (name: keyof typeof paths) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`

export async function h5ArticleBody(markdown: string, accent: string): Promise<string> {
  const raw = renderWechatMarkdown(markdown, { externalLinksToFootnotes: false, autoChapterNumbers: false, multiImageGallery: false, endColophon: false })
  const rendered = await rasterizeWechatDiagramsInHtml(raw, accent)
  return sanitizeHtml(rendered.html)
}

function absoluteArticleUrl(raw: string): string {
  try {
    const url = new URL(raw, window.location.href)
    return /^https?:$/.test(url.protocol) ? url.href : ""
  } catch { return "" }
}

function addReaderTools(nav: HTMLElement, body: HTMLElement) {
  nav.className = "tools"
  nav.setAttribute("aria-label", "阅读工具")
  nav.innerHTML = '<label class="size-tool"><input type="checkbox" class="font-switch">大字阅读</label>'
  const headings = Array.from(body.querySelectorAll("h2,h3"))
  if (!headings.length) return
  const toc = document.createElement("details")
  toc.innerHTML = `<summary>${icon("contents")} 文章目录</summary>`
  const list = document.createElement("ol")
  toc.append(list)
  headings.forEach((heading, n) => {
    heading.id = `chapter-${n + 1}`
    const li = document.createElement("li")
    if (heading.tagName === "H3") li.className = "subchapter"
    const link = document.createElement("a")
    link.href = `#${heading.id}`
    link.textContent = heading.textContent?.trim() || "章节"
    li.append(link)
    list.append(li)
  })
  nav.prepend(toc)
}

function addImageZoom(doc: Document, page: HTMLElement) {
  page.querySelectorAll<HTMLImageElement>(".reading img,.cover img").forEach((img, i) => {
    if (img.closest("a, button") || !img.hasAttribute("src")) return
    const id = `picture-${i}`
    const wrap = doc.createElement("span")
    wrap.className = "zoom-wrap"
    img.replaceWith(wrap)
    const open = doc.createElement("button")
    open.className = "zoom-button"
    open.setAttribute("popovertarget", id)
    open.setAttribute("aria-label", `放大图片：${img.alt || "配图"}`)
    open.innerHTML = icon("expand")
    const lightbox = doc.createElement("section")
    lightbox.className = "lightbox"
    lightbox.id = id
    lightbox.setAttribute("popover", "auto")
    lightbox.setAttribute("role", "dialog")
    lightbox.setAttribute("aria-label", img.alt || "大图")
    lightbox.innerHTML = `<button popovertarget="${id}" popovertargetaction="hide" aria-label="关闭大图">${icon("close")}</button>`
    lightbox.append(img.cloneNode())
    wrap.append(img, open)
    doc.body.append(lightbox)
  })
}

export function buildH5Document(edition: Edition, bodyHtml: string, title: string, coverUrl?: string): string {
  const doc = new DOMParser().parseFromString(edition.html, "text/html")
  doc.documentElement.lang = "zh-CN"
  const charset = doc.createElement("meta")
  charset.setAttribute("charset", "utf-8")
  doc.head.prepend(charset)
  const viewport = doc.createElement("meta")
  viewport.name = "viewport"
  viewport.content = "width=device-width, initial-scale=1"
  const referrer = doc.createElement("meta")
  referrer.name = "referrer"
  referrer.content = "no-referrer"
  const style = doc.createElement("style")
  style.textContent = readerCss
  doc.head.insertBefore(style, doc.querySelector("style"))
  doc.head.append(viewport, referrer)
  const page = doc.querySelector("main")
  if (!page) throw new Error("H5 模板缺少正文区域")
  page.querySelectorAll("i[data-icon]").forEach(el => {
    el.outerHTML = icon(el.getAttribute("data-icon") as keyof typeof paths)
  })
  const slot = (name: string) => {
    const element = page.querySelector<HTMLElement>(`[data-slot="${name}"]`)
    if (!element) throw new Error(`H5 模板缺少排版区域 ${name}`)
    return element
  }
  const body = slot("body")
  body.innerHTML = bodyHtml
  const heading = body.firstElementChild?.tagName === "H1" ? body.firstElementChild : null
  const headline = title.trim() || heading?.textContent?.trim() || "未命名推文"
  if (heading?.textContent?.replace(/\s/g, "") === headline.replace(/\s/g, "")) heading.remove()
  doc.title = headline
  slot("title").textContent = headline
  const length = (body.textContent || "").replace(/\s/g, "").length
  slot("meta").textContent = `约 ${Math.max(1, Math.ceil(length / 420))} 分钟阅读`

  const cover = slot("cover")
  const coverSrc = coverUrl?.startsWith("data:image/") ? coverUrl : coverUrl ? absoluteArticleUrl(coverUrl) : ""
  if (coverSrc) {
    cover.className = "cover"
    const img = doc.createElement("img")
    img.setAttribute("src", coverSrc)
    img.alt = "文章封面"
    cover.append(img)
  } else cover.remove()
  body.querySelectorAll<HTMLImageElement>("img[src]").forEach(img => {
    const src = img.getAttribute("src") || ""
    if (!src.startsWith("data:image/")) {
      const url = absoluteArticleUrl(src)
      if (url) img.setAttribute("src", url)
      else img.removeAttribute("src")
    }
  })
  body.querySelectorAll<HTMLAnchorElement>("a[href]").forEach(link => {
    const href = link.getAttribute("href") || ""
    if (href.startsWith("#")) return
    const url = absoluteArticleUrl(href)
    if (url) { link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer" }
  })
  body.querySelectorAll(".task-list-item > .task-list-status").forEach(status => {
    const input = doc.createElement("input")
    input.type = "checkbox"
    input.defaultChecked = status.textContent === "✓"
    input.setAttribute("aria-label", status.parentElement?.textContent?.replace(/^[✓○]\s*/, "").trim() || "清单项")
    status.replaceWith(input)
  })
  addReaderTools(slot("tools"), body)
  addImageZoom(doc, page)
  return "<!doctype html>\n" + doc.documentElement.outerHTML
}

export async function portableH5Document(html: string, signal: AbortSignal): Promise<string> {
  const doc = new DOMParser().parseFromString(html, "text/html")
  const images = Array.from(doc.images)
  const sources = new Set(images.map(img => img.getAttribute("src") || "").filter(src => {
    if (!src.startsWith(window.location.origin + "/")) return false
    return /^\/(api\/images\/uploads\/|api\/covers\/|covers\/|uploads\/)/.test(new URL(src).pathname)
  }))
  // 工作台图片随 HTML 带走，外站原图仍沿用作者提供的地址。相同图片的大图与缩略图只读取一次。
  for (const src of sources) {
    const data = await readH5ArticleImage(src, signal)
    for (const img of images) if (img.getAttribute("src") === src) img.setAttribute("src", data)
  }
  return "<!doctype html>\n" + doc.documentElement.outerHTML
}
