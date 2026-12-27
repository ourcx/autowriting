import { useMemo, useState } from "react"
import type { WechatAnalyticsSnapshot, WechatPublication } from "../../../shared/wechatAnalytics"
import { wechatPublicationLinkKey } from "../../../shared/wechatArticleUrl"
import Button from "../Button/Button"
import { Collapse, Input } from "../FormControls/FormControls"
import "./WechatPublications.css"

const metrics = [["likes", "点赞"], ["shares", "转发"], ["wows", "在看（爱心）"], ["comments", "留言"], ["reads", "阅读"], ["reprints", "转载"]] as const
const pageSize = 8
const formatCount = (n?: number) => n?.toLocaleString() ?? "—"

function indexLinks(items: WechatPublication[]) {
  const targets = new Map<string, WechatPublication>()
  const incoming = new Map<string, Set<WechatPublication>>()
  for (const item of items) {
    for (const url of [item.url, item.body?.alias]) if (url) targets.set(wechatPublicationLinkKey(url), item)
  }
  for (const item of items) {
    for (const link of item.body?.links ?? []) {
      const target = targets.get(wechatPublicationLinkKey(link))
      if (!target || target === item) continue
      const sources = incoming.get(target.id) ?? new Set()
      sources.add(item)
      incoming.set(target.id, sources)
    }
  }
  return { targets, incoming }
}

export default function WechatPublications({ snapshot }: { snapshot: WechatAnalyticsSnapshot }) {
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState("")
  const catalog = snapshot.publications
  const graph = useMemo(() => indexLinks(catalog?.items ?? []), [catalog])
  const periodReads = useMemo(() => new Map(snapshot.articles.map(item => [item.id, item.reads])), [snapshot])
  const items = catalog?.items ?? []
  const matched = items.filter(item => selected ? item.id === selected : item.title.toLowerCase().includes(query.trim().toLowerCase()))
  const last = Math.max(0, Math.ceil(matched.length / pageSize) - 1)
  const current = Math.min(page, last)
  const reset = () => { setSelected(""); setQuery(""); setPage(0) }
  const relatedButton = (item: WechatPublication) => <Button variant="plain" key={item.id} onClick={() => { setSelected(item.id); setPage(0) }}>{item.title}</Button>
  return <section className="wechat-publications" aria-label="微信发表记录">
    <header><h2>微信发表记录</h2>{catalog?.collectedAt && <span>更新于 {new Date(catalog.collectedAt).toLocaleString()}</span>}</header>
    {catalog?.unavailable && <p role="status">本次未能读取发表记录。{catalog.collectedAt ? "当前显示上次取得的数据。" : "请检查微信后台连接后再同步。"}</p>}
    {!catalog ? <p>此快照还没有发表记录。重新同步微信数据后可查看逐篇互动和关联推文。</p> : <>
      {(items.length > 0 || !catalog.unavailable) && <p>已同步 {items.length} 篇{catalog.complete ? "" : "（部分记录）"}，其中 {items.filter(item => item.body?.checkedAt).length} 篇已检查正文引用。互动数字为发表以来累计，— 表示微信未返回。</p>}
      {items.length > 0 && <>
        <div className="wp-search"><Input aria-label="搜索已发表推文" placeholder="搜索已发表推文" value={query} onChange={e => { setQuery(e.target.value); setSelected(""); setPage(0) }} />
          {selected && <Button onClick={reset}>返回全部推文</Button>}</div>
        {matched.length === 0 && <p>没有匹配的推文。</p>}
        {matched.slice(current * pageSize, (current + 1) * pageSize).map(item => {
          const siblings = items.filter(other => other.id !== item.id && other.batchId && other.batchId === item.batchId)
          const incoming = [...(graph.incoming.get(item.id) ?? [])]
          return <article key={item.id} className="wp-row">
            <h3>{item.url ? <a href={item.url} target="_blank" rel="noreferrer">{item.title}</a> : item.title}</h3>
            <div className="wp-meta">{item.publishedAt && <span>{item.publishedAt} 发表</span>}{periodReads.has(item.id) && <span>期间阅读 {formatCount(periodReads.get(item.id))} 人</span>}</div>
            <dl>{metrics.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{formatCount(item[key])}</dd></div>)}</dl>
            <Collapse label="关联推文" defaultOpen={selected === item.id}>
              {siblings.length > 0 && <p>同次群发<span className="wp-links">{siblings.map(relatedButton)}</span></p>}
              {item.albums.map(album => <p key={album.id}>合集《{album.title || album.id}》<span className="wp-links">{items.filter(other => other !== item && other.albums.some(a => a.id === album.id)).map(relatedButton)}</span></p>)}
              <p>{item.body?.checkedAt ? `正文引用 ${item.body.links?.length ?? 0} 篇${item.body.truncated ? '（仅列前 100 篇）' : ''}` : item.body?.attemptedAt ? '本次未读到公开正文' : '正文引用待检查'}
                {item.body?.checkedAt && item.body.attemptedAt !== item.body.checkedAt && '（本次未读到正文，沿用上次结果）'}
                <span className="wp-links">{item.body?.links?.map((url, index) => {
                  const target = graph.targets.get(wechatPublicationLinkKey(url))
                  return target ? <span key={url}>{relatedButton(target)}</span> : <a key={url} href={url} target="_blank" rel="noreferrer">引用原文 {index + 1}</a>
                })}</span></p>
              {incoming.length > 0 && <p>被以下推文引用<span className="wp-links">{incoming.map(relatedButton)}</span></p>}
            </Collapse>
          </article>
        })}
        {last > 0 && <nav aria-label="发表记录翻页"><Button disabled={!current} onClick={() => setPage(current - 1)}>上一页</Button><span>{current + 1} / {last + 1}</span><Button disabled={current >= last} onClick={() => setPage(current + 1)}>下一页</Button></nav>}
      </>}
    </>}
  </section>
}
