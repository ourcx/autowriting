import { WECHAT_SEMANTIC_BASE_CSS } from "../../../shared/defaultStyleTemplates"
import type { H5Edition } from "../../../shared/h5Editions"
import { buildRhythmOverrideCss, type WechatTypographyOptions } from "../../../shared/wechatTypography"
import { readH5ArticleImage } from "../../utils/apiHelpers"
import { sanitizeHtml } from "../../utils/sanitizeHtml"
import { renderWechatMarkdown } from "../../utils/wechatMarkdown"
import { rasterizeWechatDiagramsInHtml } from "../../utils/wechatDiagrams"
import readerPage from "./templates/reader.html?raw"

function absoluteArticleUrl(raw: string): string {
  try {
    const url = new URL(raw, window.location.href)
    return /^https?:$/.test(url.protocol) ? url.href : ""
  } catch { return "" }
}

export async function buildH5Document(
  edition: H5Edition, markdown: string, title: string, fontSize: number, typography?: WechatTypographyOptions,
): Promise<string> {
  const doc = new DOMParser().parseFromString(readerPage, "text/html")
  const body = doc.getElementById("wemd")
  const heading = doc.querySelector("main > h1")
  if (!body || !heading) throw new Error("缺少图文正文区域")

  // 和同一端的复制、草稿使用相同正文及样式。封面和标题由微信单独管理。
  const raw = renderWechatMarkdown(markdown, typography, edition.wechat, title)
  const rendered = await rasterizeWechatDiagramsInHtml(raw, edition.ink)
  body.innerHTML = sanitizeHtml(rendered.html)
  const sourceTitle = !title.trim() && body.firstElementChild?.tagName === "H1" ? body.firstElementChild : null
  const headline = title.trim() || sourceTitle?.textContent?.trim() || ""
  sourceTitle?.remove()
  doc.title = headline
  if (headline) heading.textContent = headline
  else heading.remove()

  const style = doc.createElement("style")
  style.textContent = [WECHAT_SEMANTIC_BASE_CSS, edition.css, typography ? buildRhythmOverrideCss(typography.rhythmPreset) : ""].join("\n")
  doc.head.append(style)
  body.style.fontSize = `${fontSize}px`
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
  return "<!doctype html>\n" + doc.documentElement.outerHTML
}

export async function portableH5Document(html: string, signal: AbortSignal): Promise<string> {
  const doc = new DOMParser().parseFromString(html, "text/html")
  const images = Array.from(doc.images)
  const sources = new Set(images.map(img => img.getAttribute("src") || "").filter(src => {
    if (!src.startsWith(window.location.origin + "/")) return false
    return /^\/(api\/images\/uploads\/|api\/covers\/|covers\/|uploads\/)/.test(new URL(src).pathname)
  }))
  // 工作台图片随 HTML 带走，外站原图仍沿用作者提供的地址。同一张图只读取一次。
  for (const src of sources) {
    const data = await readH5ArticleImage(src, signal)
    for (const img of images) if (img.getAttribute("src") === src) img.setAttribute("src", data)
  }
  return "<!doctype html>\n" + doc.documentElement.outerHTML
}
