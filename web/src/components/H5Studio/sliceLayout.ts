export const SHEET_WIDTH = 360

export interface WechatSliceDraft {
  templateId: string
  getContent: () => Promise<string>
}

export function wechatSheetContent(urls: string[], sourceHtml: string): string {
  const doc = new DOMParser().parseFromString(sourceHtml, "text/html")
  const body = document.createElement("section")
  body.className = "wx-sheet-draft"
  for (const [index, url] of urls.entries()) {
    const img = document.createElement("img")
    img.src = url
    img.alt = `正文切片 ${index + 1}`
    img.style.cssText = "display:block;width:100%;height:auto;margin:0"
    body.append(img)
  }
  // 像素里的链接无法点开。将原本可点击的链接以原标签和顺序附在图片后。
  const seen = new Set<string>()
  for (const link of doc.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (!/^https?:$/.test(link.protocol) || seen.has(link.href)) continue
    const p = document.createElement("p")
    const a = document.createElement("a")
    a.href = link.href
    a.textContent = link.textContent?.trim() || link.href
    p.append(a)
    body.append(p)
    seen.add(link.href)
  }
  return body.outerHTML
}
