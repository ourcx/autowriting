import { browserArticleEndpoint } from "./browserModel.ts"

const COMIC_ALT_PREFIX = "篇末四格｜"
export function isClosingComicAlt(alt: string): boolean {
  return alt.startsWith(COMIC_ALT_PREFIX) || alt.startsWith("篇末三格｜")
}
const comicImage = /^!\[篇末[三四]格｜[^\]\n]*\]\(\/api\/images\/uploads\/[\w.-]+\.png\)$/

// 只认本功能写入的独立图片行。作者在示例代码里引用同一段 Markdown 时应保留原样。
export function withoutClosingComic(markdown: string): string {
  let fence = ""
  return markdown.split("\n").filter(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = ""
      return true
    }
    return fence || !comicImage.test(line.trimEnd())
  }).join("\n")
}

export function attachClosingComic(markdown: string, url: string, captions: string[]): string {
  if (!/^\/api\/images\/uploads\/[\w.-]+\.png$/.test(url)) throw new Error("漫画图片地址无效")
  const alt = captions.join(" ").replace(/[[\]\\\r\n]/g, " ")
  return `${withoutClosingComic(markdown).trimEnd()}\n\n![${COMIC_ALT_PREFIX}${alt}](${url})\n`
}

export function comicArticleExcerpt(markdown: string): string {
  const text = withoutClosingComic(markdown).replace(/!\[[^\]\n]*\]\([^\n)]*\)/g, "").trim()
  if (text.length <= 18000) return text
  // 长稿同时保留开头、中段和收尾，避免遗漏后来才交代的事实。
  const middle = Math.floor(text.length / 2)
  return [text.slice(0, 5990), text.slice(middle - 2995, middle + 2995), text.slice(-5990)].join("\n[…]\n")
}

export interface ClosingComicPreview {
  image: string
  captions: string[]
}

export function comicOpenAiImageKey(config: { coverProvider?: unknown; coverApiKey?: unknown; articleProvider?: unknown; articleBaseUrl?: unknown; articleApiKey?: unknown }): string {
  const coverKey = ["openai", "gpt-image"].includes(String(config.coverProvider)) && config.coverApiKey
  const official = browserArticleEndpoint(config.articleProvider, config.articleBaseUrl) === "https://api.openai.com/v1/chat/completions"
  return String(coverKey || (official && config.articleApiKey) || "").trim()
}
