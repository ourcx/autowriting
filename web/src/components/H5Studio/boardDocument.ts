import MarkdownIt from "markdown-it"
import DOMPurify from "dompurify"
import { isClosingComicAlt } from "../../../shared/closingComic"
import type { H5Edition } from "../../../shared/h5Editions"
import { markdownItMath } from "../../utils/mathPlugin"
import baseCss from "./templates/sheets.css?raw"
import press from "./templates/boards/press.html?raw"
import field from "./templates/boards/field.html?raw"
import gallery from "./templates/boards/gallery.html?raw"
import brief from "./templates/boards/brief.html?raw"
import guide from "./templates/boards/guide.html?raw"
import letter from "./templates/boards/letter.html?raw"

const designs = { press, field, gallery, brief, guide, letter }
const materials = new MarkdownIt({ html: false, linkify: true }).use(markdownItMath)
const docFrom = (html: string) => new DOMParser().parseFromString(html, "text/html")
const serialize = (doc: Document) => "<!doctype html>\n" + doc.documentElement.outerHTML

interface Scene {
  title: string
  content: Element[]
  picture?: HTMLImageElement
}

function fillBoard(template: HTMLTemplateElement, scene: Scene) {
  const fragment = template.content.cloneNode(true) as DocumentFragment
  const slot = (name: string) => fragment.querySelector(`[data-slot="${name}"]`)
  if (!scene.title) fragment.querySelector('[data-if="title"]')?.remove()
  if (!scene.picture) fragment.querySelector('[data-if="media"]')?.remove()
  const heading = slot("title")
  if (scene.title && heading) heading.textContent = scene.title
  else heading?.remove()
  if (scene.picture) slot("media")?.append(scene.picture)
  else slot("media")?.remove()
  if (scene.content.length) slot("copy")?.append(...scene.content)
  else slot("copy")?.remove()
  return fragment
}

export function buildBoardDocument(edition: H5Edition, markdown: string, title: string): string {
  const doc = docFrom(designs[edition.id])
  const opener = doc.querySelector<HTMLTemplateElement>("template[data-opener]")
  const print = doc.querySelector<HTMLTemplateElement>("template:not([data-opener])")
  if (!print || !opener) throw new Error("图版模板缺失")
  const main = doc.createElement("main")
  const article = docFrom(DOMPurify.sanitize(materials.render(markdown)))
  const styles = doc.createElement("style")
  styles.textContent = baseCss
  doc.head.prepend(styles)
  doc.title = title
  doc.documentElement.lang = "zh-CN"
  // 仅将原文作为图版的素材。构图、图像位置和文字阅读顺序由独立 HTML 模板定义。
  let scene: Scene = { title: "", content: [] }
  const flush = () => {
    if (scene.title || scene.picture || scene.content.length) {
      // 没有小标题时，直接取原文第一句话作为海报主文案，保留链接和富文本段落原样。
      const lead = scene.content[0]
      if (!main.childElementCount && !scene.title && lead?.matches("p") && lead.childNodes.length === 1 && lead.firstChild?.nodeType === Node.TEXT_NODE) {
        const sentence = lead.textContent?.match(/^\s*(.{2,60}?[。！？!?]|.{2,32}$)\s*/u)
        if (sentence) {
          scene.title = sentence[1]
          lead.textContent = lead.textContent?.slice(sentence[0].length) || ""
          if (!lead.textContent) scene.content.shift()
        }
      }
      main.append(fillBoard(main.childElementCount ? print : opener, scene))
    }
    scene = { title: "", content: [] }
  }
  for (const node of [...article.body.children]) {
    if (node.matches("h1,h2,h3")) {
      const text = node.textContent?.trim() || ""
      if (node === article.body.firstElementChild && node.tagName === "H1" && text.replace(/\s/g, "") === title.replace(/\s/g, "")) continue
      flush()
      scene.title = text
      continue
    }
    const image = node.tagName === "P" && node.childNodes.length === 1 ? node.querySelector("img:only-child") as HTMLImageElement | null : null
    if (image && isClosingComicAlt(image.alt)) {
      flush()
      const comic = doc.createElement("section")
      comic.className = "sheet-comic"
      comic.setAttribute("data-wechat-slice", "")
      comic.append(image)
      main.append(comic)
    } else if (image && !scene.picture) {
      scene.picture = image
    } else {
      if (node.matches("blockquote")) {
        const p = node.querySelector("p")
        const first = p?.firstChild
        if (first?.nodeType === Node.TEXT_NODE) first.textContent = first.textContent?.replace(/^\[![A-Z]+\]\s*/, "").replace(/^点击展开[：:]\s*/, "") || ""
      }
      scene.content.push(node)
    }
  }
  flush()
  doc.body.replaceChildren(main)
  return prepareBoardHtml(serialize(doc))
}

/** 独立源稿不经过 Markdown 渲染。保留作者的版面、CSS 和 SVG，使用无脚本沙箱预览、离屏转图。 */
export function prepareBoardHtml(source: string): string {
  const doc = docFrom(source)
  const css = [...doc.querySelectorAll("style")].map(style => style.textContent || "").join("\n")
  if (doc.querySelector('link[rel~="stylesheet" i]') || /@import\b/i.test(css)) throw new Error("请把外部样式表放进 HTML 的 <style> 后再导入")
  const clean = DOMPurify.sanitize(doc.body.innerHTML, {
    FORBID_TAGS: ["style", "script", "iframe", "object", "embed", "link", "form", "base", "meta", "foreignObject"],
    USE_PROFILES: { html: true, svg: true, svgFilters: false },
  })
  const result = docFrom('<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"></head><body></body></html>')
  const policy = result.createElement("meta")
  policy.httpEquiv = "Content-Security-Policy"
  policy.content = "default-src 'none'; frame-src 'self' about:; style-src 'unsafe-inline'; img-src data: https: http:; font-src data:; base-uri 'none'; form-action 'none'"
  result.head.append(policy)
  result.title = doc.title
  const style = result.createElement("style")
  style.textContent = css.replace(/</g, "\\3c ")
  result.head.append(style)
  result.body.innerHTML = clean
  // 保留根节点的主题选择器、语言和书写方向，例如 html 上定义的 CSS 变量。
  for (const [from, to] of [[doc.documentElement, result.documentElement], [doc.body, result.body]]) {
    for (const attr of ["id", "class", "style", "lang", "dir"]) {
      const value = from.getAttribute(attr)
      if (value !== null) to.setAttribute(attr, value)
    }
  }
  if (!result.body.textContent?.trim() && !result.body.querySelector("img,svg,canvas")) throw new Error("HTML 中没有可排版的正文或图像")
  if (!result.body.querySelector("[data-wechat-slice]")) result.body.setAttribute("data-wechat-slice", "")
  for (const img of result.images) {
    const raw = img.getAttribute("src")?.trim()
    if (!raw || raw.startsWith("data:image/")) continue
    if (raw.startsWith("/") || /^https?:\/\//i.test(raw)) img.src = new URL(raw, location.href).href
    else throw new Error("HTML 引用了本地图片，请将图片嵌入 HTML，或使用工作台图片地址")
  }
  return serialize(result)
}
