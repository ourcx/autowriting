import { useEffect, useRef, useState } from "react"
import { BarChart3, BookOpen, CheckSquare, Compass, Download, FileCode2, Image as ImageIcon, Loader2, Mail, X } from "lucide-react"
import Button from "../Button/Button"
import { toast } from "../Toast/Toast"
import { h5Editions as editions, type H5Edition as Edition } from "../../../shared/h5Editions"
import type { WechatTypographyOptions } from "../../../shared/wechatTypography"
import { buildH5Document, portableH5Document } from "./h5Document"
import "./H5Studio.css"

const icons = { news: BookOpen, compass: Compass, frame: ImageIcon, plot: BarChart3, checklist: CheckSquare, letter: Mail }

interface H5StudioProps {
  markdown: string
  title: string
  fontSize?: number
  typography?: WechatTypographyOptions
  templateId: string
  className: string
  onSelectWechat: (id: string) => void
}

function H5Panel({ markdown, title, templateId, fontSize = 16, typography, onSelectWechat, onClose }: H5StudioProps & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState<Edition>(() => editions.find(t => t.wechat === templateId) || editions[0])
  const [result, setPreview] = useState<{ url: string; html: string; edition: Edition } | null>(null)
  const preview = result?.edition === selected ? result : null
  const [error, setError] = useState("")
  const [exporting, setExporting] = useState(false)
  const downloadRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => { element?.close(); downloadRequest.current?.abort() }
  }, [])
  useEffect(() => {
    let active = true
    let url = ""
    setPreview(null)
    setExporting(false)
    setError("")
    buildH5Document(selected, markdown, title, fontSize, typography).then(html => {
      if (!active) return
      url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }))
      setPreview({ url, html, edition: selected })
    }).catch(() => { if (active) setError("无法预览这份排版，请检查正文后重试。") })
    return () => { active = false; downloadRequest.current?.abort(); if (url) URL.revokeObjectURL(url) }
  }, [selected, markdown, title, fontSize, typography])

  async function download() {
    if (!preview || downloadRequest.current) return
    const controller = new AbortController()
    downloadRequest.current = controller
    setExporting(true)
    setError("")
    try {
      const html = await portableH5Document(preview.html, controller.signal)
      if (controller.signal.aborted) return
      const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }))
      const a = document.createElement("a")
      a.href = url
      a.download = `${(title || "推文").replace(/[\\/:*?"<>|]/g, "-").slice(0, 70)}-${selected.name}.html`
      document.body.append(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "H5 导出失败，请重试")
    } finally {
      downloadRequest.current = null
      if (!controller.signal.aborted) setExporting(false)
    }
  }

  return <dialog ref={dialog} aria-label="H5 排版" className="h5-studio" onCancel={e => { e.preventDefault(); onClose() }}>
    <header className="h5-studio-head"><h2><FileCode2 size={19} />H5 排版</h2><Button variant="plain" aria-label="关闭 H5 排版" onClick={onClose}><X size={19} /></Button></header>
    <div className="h5-workspace">
      <aside aria-label="H5 模板" className="h5-choices">
        {editions.map(t => {
          const Icon = icons[t.icon]
          return <Button key={t.id} variant="plain" aria-pressed={selected === t} disabled={exporting} onClick={() => setSelected(t)}>
            <span className="h5-swatch" style={{ color: t.ink, backgroundColor: t.paper }}><Icon size={19} /></span>
            <span><strong>{t.name}</strong><small>{t.fit}</small></span>
          </Button>
        })}
      </aside>
      <div className="h5-preview">{preview
        ? <iframe title="H5 读者预览" src={preview.url} sandbox="allow-popups allow-popups-to-escape-sandbox" />
        : <span role="status">{error || "正在排版…"}</span>}</div>
    </div>
    {error && <p role="alert" className="h5-error">{error}</p>}
    <footer className="h5-actions">
      <Button variant="secondary" disabled={exporting} onClick={() => { onSelectWechat(selected.wechat); toast.success("已应用配套公众号样式"); onClose() }}>使用配套公众号样式</Button>
      <Button variant="primary" onClick={() => void download()} disabled={!preview || exporting}>
        {exporting ? <Loader2 size={15} /> : <Download size={15} />}{exporting ? "打包配图…" : "下载 H5"}
      </Button>
    </footer>
  </dialog>
}

export default function H5Studio(props: H5StudioProps) {
  const [open, setOpen] = useState(false)
  return <>
    <Button variant="plain" className={props.className} disabled={!props.markdown.trim()} onClick={() => setOpen(true)}>
      <FileCode2 size={15} /><span>H5 排版</span>
    </Button>
    {open && <H5Panel {...props} onClose={() => setOpen(false)} />}
  </>
}
