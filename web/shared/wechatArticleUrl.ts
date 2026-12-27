// 参数中含文章签名时保留原始顺序与编码，旧版分享链接可直接升级为 HTTPS。
export function normalizeWechatArticleUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    if (!["http:", "https:"].includes(url.protocol) || url.hostname !== "mp.weixin.qq.com"
      || url.username || url.password || url.port) return null
    if (!/^\/s\/[\w-]+\/?$/.test(url.pathname) && !(url.pathname === "/s"
      && ((url.searchParams.has("__biz") && url.searchParams.has("mid")) || url.searchParams.has("signature")))) return null
    url.protocol = "https:"
    url.hash = ""
    return url.href
  } catch { return null }
}

// 后台链接可能带登录或跟踪参数，快照只保留打开公开原文需要的字段。
export function publicWechatPublicationUrl(value: string): string | null {
  const normalized = normalizeWechatArticleUrl(value.replace(/&amp;/g, "&"))
  if (!normalized) return null
  const url = new URL(normalized)
  const clean = new URL(url.origin + url.pathname.replace(/\/$/, ""))
  if (clean.pathname === "/s") {
    const biz = url.searchParams.get("__biz")
    const mid = url.searchParams.get("mid")
    const idx = url.searchParams.get("idx")
    if (!biz || !/^[\w+/=-]{1,128}$/.test(biz) || !mid || !/^\d{1,20}$/.test(mid)) return null
    clean.searchParams.set("__biz", biz)
    clean.searchParams.set("mid", mid)
    if (idx && /^\d{1,3}$/.test(idx)) clean.searchParams.set("idx", idx)
    const sn = url.searchParams.get("sn")
    if (sn && /^[\w-]{1,128}$/.test(sn)) clean.searchParams.set("sn", sn)
  }
  return clean.href.length <= 512 ? clean.href : null
}

export function wechatPublicationLinkKey(value: string): string {
  const url = new URL(value)
  if (url.pathname === "/s" && url.searchParams.has("idx")) url.searchParams.delete("sn")
  return url.href
}
