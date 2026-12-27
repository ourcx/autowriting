import { useEffect, useState } from "react"
import { Bookmark, ChevronDown, ExternalLink, RotateCw, Search, SlidersHorizontal } from "lucide-react"
import { radarViews, withResearch, type RadarAction, type RadarPage, type RadarView } from "../../../shared/radarLibrary"
import type { RadarPitchCard } from "../../../shared/growthEngine"
import { aiRequestConfig, loadAIConfig } from "../../utils/aiConfig"
import { extractErrorMessage, fetchRadarLibrary, researchRadarEntry, updateRadarLibrary } from "../../utils/apiHelpers"
import { Collapse } from "../FormControls/FormControls"
import Button from "../Button/Button"
import { toast } from "../Toast/Toast"
import "./RadarLibrary.css"

interface RadarLibraryProps {
  revision: string
  notice: string | null
  scanning: boolean
  creatingId: string | null
  onCreate: (id: string, pitch: RadarPitchCard) => Promise<void>
}

const labels = { ready: "推荐", saved: "收藏", seen: "看过", ignored: "已忽略" }
const empty = {
  ready: "暂无新选题。试试「寻找新选题」，或到「看过」翻阅之前的推荐。",
  saved: "还没有收藏。在推荐中收藏感兴趣的选题，稍后可以接着调查。",
  seen: "换一批后，上一批选题会保存在这里。",
  ignored: "没有已忽略的选题。",
}

export default function RadarLibrary({ revision, scanning, notice, creatingId, onCreate }: RadarLibraryProps) {
  const [view, setView] = useState<RadarView>("ready")
  const [page, setPage] = useState(0)
  const [data, setData] = useState<RadarPage | null>(null)
  const [error, setError] = useState("")
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState("")
  const [expanded, setExpanded] = useState("")

  useEffect(() => {
    let active = true
    setError("")
    void fetchRadarLibrary(view, page).then(result => {
      if (!active) return
      if (page && !result.entries.length) setPage(page - 1)
      else setData(result)
    }).catch(e => {
      if (active) setError(extractErrorMessage(e, "选题库加载失败"))
    })
    return () => { active = false }
  }, [revision, view, page, reload])

  const change = async (ids: string[], action: RadarAction) => {
    setBusy(action)
    try {
      await updateRadarLibrary(view, ids, action)
      setExpanded("")
      setData(null)
    } catch (e) {
      toast.error(extractErrorMessage(e, "操作失败，请重试"))
    } finally {
      setReload(n => n + 1)
      setBusy("")
    }
  }

  const research = async (id: string) => {
    setBusy(id)
    try {
      const study = await researchRadarEntry(id, { ...aiRequestConfig(loadAIConfig()) })
      setData(prev => prev && ({ ...prev, entries: prev.entries.map(item => item.id === id ? { ...item, study } : item) }))
      setExpanded(id)
    } catch (e) {
      toast.error(extractErrorMessage(e, "调查失败，已有资料仍可使用"))
    } finally {
      setBusy("")
    }
  }

  const profile = data?.profile
  const disabled = Boolean(busy || creatingId)
  return (
    <div className="rd-library" aria-label="个人选题库">
      <div className="rd-nav">
        <div className="rd-tabs">
          {radarViews.map(key => (
            <Button key={key} variant={view === key ? "secondary" : "ghost"} aria-pressed={view === key} disabled={disabled}
              onClick={() => { if (view !== key) { setView(key); setPage(0); setData(null); setExpanded("") } }}>
              {labels[key]}
            </Button>
          ))}
        </div>
      </div>
      {view === "ready" && <div className="rd-summary">
        {profile && (
          <Collapse className="rd-profile" label={<><SlidersHorizontal size={14} />推荐依据 · {profile.directions.slice(0, 2).join("、") || "关注词与订阅"}</>}>
            <p>分析了 {profile.samples} 篇近期稿件{profile.audience ? `，目标读者为${profile.audience}` : ""}。</p>
            {profile.directions.length > 0 && <p>从正文和标题识别的方向有 {profile.directions.join("、")}。</p>}
            {profile.leaders.length ? <><p>最近一期阅读中位数为 {profile.medianReads}，阅读靠前的文章包括</p>
              {profile.leaders.slice(0, 3).map((a, i) => <p key={i}>《{a.title}》 · {a.reads} 阅读</p>)}</>
              : <p>暂无公众号阅读数据，暂按已有稿件和关注方向推荐。</p>}
            {profile.threads?.map(t => <div key={t.title}>
              <p><strong>{t.question}</strong></p><p>《{t.title}》原句 · {t.evidence}</p>
            </div>)}
            <p>收藏会提高同方向的排序，忽略会降低排序。换一批只记录看过。</p>
          </Collapse>
        )}
        {data && data.total > 0 && data.total === data.entries.length && (
          <span className="rd-note">已是最后一批</span>
        )}
        {data && data.total > data.entries.length && (
          <Button variant="secondary" disabled={disabled || scanning}
            onClick={() => void change(data.entries.map(entry => entry.id), "next")}>
            <RotateCw size={14} />换一批
          </Button>
        )}
      </div>}
      {view === "ready" && (scanning || notice) && <p role="status" className="rd-note">{scanning ? "正在检索和阅读原文，可以继续查看已有选题…" : notice}</p>}
      {error ? <p className="rd-empty" role="alert">{error} <Button onClick={() => setReload(n => n + 1)}>重试</Button></p>
        : !data ? <p className="rd-empty" role="status">正在读取选题…</p>
        : !data.entries.length && !scanning ? <p className="rd-empty">{empty[view]}</p>
        : data.entries.map((entry, i) => {
          const { id, pitch: p, study } = entry
          const open = expanded === id
          const facts = p.keyFacts || []
          const day = p.publishedAt && Number.isFinite(Date.parse(p.publishedAt)) ? new Date(p.publishedAt).toLocaleDateString("zh-CN") : ""
          return <article className="rd-item" key={id}>
            <div className="rd-number">{String(page * 6 + i + 1).padStart(2, "0")}</div>
            <div className="rd-content">
              <div className="rd-meta">
                <strong>{p.relatedTitle ? "旧题新进展" : p.agentAnalyzed ? p.angle : p.matchedKeyword || "原始线索"}</strong>
                <span>{p.sourceName}{day && ` · ${day}`}</span>
                <span>{p.bodyRead ? "已读原文" : "仅有摘要"}{study && ` · 补充 ${study.sources.length} 份资料`}</span>
              </div>
              <h3>{p.title}</h3>
              <p className="rd-lead">{p.readerQuestion || p.event || p.differentiation}</p>
              {p.increment && <p><b>新信息</b>{p.increment}</p>}
              {p.fitReason && <p><b>推荐理由</b>{p.fitReason}</p>}
              {p.relatedTitle && <p><b>关联旧稿</b>《{p.relatedTitle}》</p>}
              {p.gap && <p><b>待核实</b>{p.gap}</p>}
              <div className="rd-tools">
                <Button variant="ghost" aria-expanded={open} onClick={() => setExpanded(open ? "" : id)}>
                  {open ? "收起依据" : "查看依据"}<ChevronDown size={14} />
                </Button>
                {view !== "ignored" && <Button variant="secondary" disabled={disabled} onClick={() => void research(id)}>
                  <Search size={15} />{busy === id ? "调查中…" : study ? "重新深挖" : "继续深挖"}
                </Button>}
                {view !== "ignored" && view !== "saved" && <Button variant="ghost" disabled={disabled} onClick={() => void change([id], "save")}><Bookmark size={15} />收藏</Button>}
                {view !== "ready" && <Button variant="ghost" disabled={disabled} onClick={() => void change([id], "restore")}>{view === "saved" ? "取消收藏" : "恢复推荐"}</Button>}
                {(view === "ready" || view === "seen") && <Button variant="ghost" disabled={disabled} onClick={() => void change([id], "ignore")}>忽略</Button>}
                {view !== "ignored" && <Button variant="brand" className="rd-create" disabled={disabled} onClick={() => void onCreate(id, withResearch(entry))}>
                  {creatingId === id ? "建稿中…" : "带素材建稿"}
                </Button>}
              </div>
              {open && <div className="rd-evidence">
                <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer">{p.sourceTitle} <ExternalLink size={13} /></a>
                {p.event && <p>{p.event}</p>}
                {facts.map((fact, index) => <p key={index}>· {fact}</p>)}
                {!facts.length && <p>尚无可对照的事实摘录，动笔前请核对原文。</p>}
                {study && <>
                  <h4>补充资料 · {new Date(study.researchedAt).toLocaleDateString("zh-CN")}</h4>
                  {study.sources.map(s => <section key={s.url}>
                    <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title} <ExternalLink size={13} /></a>
                    <p>{s.bodyRead ? "正文摘录" : "搜索摘要 · 待核实"} {s.date}</p>
                    <blockquote>{s.quote}</blockquote>
                  </section>)}
                  <h4>还需要核实</h4>
                  {study.pending.map((q, idx) => <p key={idx}>{q}</p>)}
                </>}
                <Collapse label="原始素材"><pre>{p.rawMaterials}</pre></Collapse>
              </div>}
            </div>
          </article>
        })}
      {data && view !== "ready" && data.total > 6 && <div className="rd-pages">
        <Button disabled={!page || disabled} onClick={() => setPage(page - 1)}>上一页</Button>
        {page + 1} / {Math.ceil(data.total / 6)}
        <Button disabled={(page + 1) * 6 >= data.total || disabled} onClick={() => setPage(page + 1)}>下一页</Button>
      </div>}
    </div>
  )
}
