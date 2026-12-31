import { useEffect, useRef, useState } from "react"
import { BarChart3, BookOpen, CheckSquare, Compass, Download, FileCode2, Image as ImageIcon, Loader2, Mail, X } from "lucide-react"
import { Input, Textarea } from "../FormControls/FormControls"
import { buildBoardDocument, prepareBoardHtml } from "./boardDocument"
import Button from "../Button/Button"
import { toast } from "../Toast/Toast"
import { h5Editions as editions, type H5Edition as Edition } from "../../../shared/h5Editions"
import type { WechatTypographyOptions } from "../../../shared/wechatTypography"
import { buildH5Document, portableH5Document } from "./h5Document"
import { extractErrorMessage, uploadLocalImage } from "../../utils/apiHelpers"
import { wechatSheetContent, type WechatSliceDraft } from "./sliceLayout"
import "./H5Studio.css"

const icons = { news: BookOpen, compass: Compass, frame: ImageIcon, plot: BarChart3, checklist: CheckSquare, letter: Mail }

interface H5StudioProps {
  markdown: string
  title: string
  fontSize?: number
  typography?: WechatTypographyOptions
  templateId: string
  className: string
  articleId?: string
  onSaveSheets: (draft: WechatSliceDraft) => Promise<boolean>
  onSelectWechat: (id: string) => void
}

interface SourceControls {
  source: string
  setSource: (html: string) => void
  onClose: () => void
}

function H5Panel({ markdown, title, templateId, fontSize = 16, typography, articleId, onSaveSheets, onSelectWechat, onClose, source, setSource }: H5StudioProps & SourceControls) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState<Edition>(() => editions.find(t => t.wechat === templateId) || editions[0])
  const [sheets, setSheets] = useState(true)
  const [useCustom, setUseCustom] = useState(Boolean(source))
  const customBoard = useCustom && source
  const emptyBoard = sheets && !customBoard && !markdown.trim()
  const [editing, setEditing] = useState(false)
  const [sourceBuffer, setSourceBuffer] = useState("")
  const inputFile = useRef<HTMLInputElement>(null)
  const [result, setPreview] = useState<{ url: string; html: string; edition: Edition; sheets: boolean } | null>(null)
  const preview = result?.edition === selected && result.sheets === sheets ? result : null
  const [error, setError] = useState("")
  const [transfer, setTransfer] = useState<"file" | "draft" | null>(null)
  const exporting = transfer !== null
  const rendered = useRef<{ files: File[]; urls: string[] } | null>(null)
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
    setTransfer(null)
    rendered.current = null
    setError("")
    if (emptyBoard) return
    const makeDocument = async () => sheets
      ? customBoard ? prepareBoardHtml(customBoard) : buildBoardDocument(selected, markdown, title)
      : buildH5Document(selected, markdown, title, fontSize, typography)
    makeDocument().then(html => {
      if (!active) return
      url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }))
      setPreview({ url, html, edition: selected, sheets })
    }).catch(() => { if (active) setError("无法预览这份排版，请检查正文后重试。") })
    return () => { active = false; downloadRequest.current?.abort(); if (url) URL.revokeObjectURL(url) }
  }, [selected, markdown, title, fontSize, typography, sheets, customBoard, emptyBoard])

  function applySource(value: string) {
    try {
      const html = prepareBoardHtml(value)
      setSource(html)
      setUseCustom(true)
      setEditing(false)
      setError("")
    } catch (err) {
      setError(err instanceof Error ? err.message : "HTML 无法载入")
    }
  }

  async function exportArticle(target: "file" | "draft" | "source") {
    if (!preview || downloadRequest.current) return
    const controller = new AbortController()
    const signal = controller.signal
    downloadRequest.current = controller
    setTransfer(target === "draft" ? "draft" : "file")
    setError("")
    try {
      async function getSheets(html: string) {
        if (rendered.current) return rendered.current
        const portable = await portableH5Document(html, signal)
        const files = await (await import("./exportSheets")).renderWechatSheets(portable, signal)
        signal.throwIfAborted()
        rendered.current = { files, urls: [] }
        return rendered.current
      }
      if (target === "draft") {
        const saved = await onSaveSheets({ templateId: customBoard ? "h5-custom" : selected.wechat, getContent: async () => {
          const result = await getSheets(preview.html)
          // 已上传的切片沿用原地址，部分失败后可在当前预览中直接重试。
          for (const file of result.files.slice(result.urls.length)) {
            signal.throwIfAborted()
            const { url } = await uploadLocalImage(file, articleId)
            result.urls.push(url)
          }
          signal.throwIfAborted()
          return wechatSheetContent(result.urls, preview.html)
        } })
        if (saved) onClose()
        else setError("草稿未保存，请检查发布标题和公众号绑定后重试。")
        return
      }
      const archive = sheets && target !== "source"
      const blob = archive
        ? await (await import("./exportSheets")).zipWechatSheets((await getSheets(preview.html)).files)
        : new Blob([await portableH5Document(preview.html, signal)], { type: "text/html;charset=utf-8" })
      if (controller.signal.aborted) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `${(title || "推文").replace(/[\\/:*?"<>|]/g, "-").slice(0, 70)}-${customBoard && sheets ? "自定义图版" : selected.name}${archive ? "-微信切片.zip" : ".html"}`
      document.body.append(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch (err) {
      if (!controller.signal.aborted) setError(extractErrorMessage(err, "H5 导出失败，请重试"))
    } finally {
      downloadRequest.current = null
      if (!signal.aborted) setTransfer(null)
    }
  }

  return <dialog ref={dialog} aria-label="H5 排版" className="h5-studio" onCancel={e => { e.preventDefault(); if (transfer !== "draft") onClose() }}>
    <header className="h5-studio-head"><h2><FileCode2 size={19} />H5 排版</h2><Button variant="plain" aria-label="关闭 H5 排版" disabled={transfer === "draft"} onClick={onClose}><X size={19} /></Button></header>
    <div role="group" aria-label="导出格式" className="h5-formats">
      <Button variant="plain" aria-pressed={sheets} disabled={exporting} onClick={() => setSheets(true)}>独立 HTML 图版</Button>
      <Button variant="plain" aria-pressed={!sheets} disabled={exporting} onClick={() => { setSheets(false); setEditing(false) }}>公众号图文</Button>
    </div>
    {sheets && <div className="h5-source-tools">
      <Input ref={inputFile} hidden className="h5-file" type="file" accept=".html,.htm,text/html" aria-label="选择 HTML 文件" onChange={async e => {
        const file = e.currentTarget.files?.[0]
        e.currentTarget.value = ""
        if (file) {
          try { applySource(await file.text()) }
          catch { setError("HTML 文件读取失败") }
        }
      }} />
      <Button variant="plain" disabled={exporting} onClick={() => inputFile.current?.click()}>导入 HTML</Button>
      <Button variant="plain" disabled={exporting} onClick={() => { setSourceBuffer(customBoard || preview?.html || ""); setEditing(true) }}>编辑源码</Button>
      <Button variant="plain" disabled={!preview || exporting || editing} onClick={() => void exportArticle("source")}>下载源稿</Button>
    </div>}
    {editing ? <div className="h5-source-editor">
      <label htmlFor="h5-board-source">HTML 源码</label>
      <small>每个 data-wechat-slice 元素是一张图版。可直接编写 HTML、CSS 或内嵌插画。</small>
      <Textarea id="h5-board-source" value={sourceBuffer} spellCheck={false} onChange={e => setSourceBuffer(e.target.value)} />
      <div><Button variant="plain" onClick={() => { setEditing(false); setError("") }}>取消</Button><Button variant="primary" onClick={() => applySource(sourceBuffer)}>应用源码</Button></div>
    </div> : <div className="h5-workspace">
      <aside aria-label="H5 模板" className="h5-choices">
        {sheets && source && <Button variant="plain" className="h5-custom-active" disabled={exporting} aria-pressed={Boolean(customBoard)} onClick={() => setUseCustom(true)}>自定义图版</Button>}
        {editions.map(t => {
          const Icon = icons[t.icon]
          return <Button key={t.id} variant="plain" aria-pressed={selected === t && !(sheets && customBoard)} disabled={exporting} onClick={() => { if (sheets) setUseCustom(false); setSelected(t) }}>
            <span className="h5-swatch" style={{ color: t.ink, backgroundColor: t.paper }}><Icon size={19} /></span>
            <span><strong>{t.name}</strong><small>{t.fit}</small></span>
          </Button>
        })}
      </aside>
      <div className="h5-preview">{preview
        ? <iframe title="H5 读者预览" src={preview.url} sandbox="allow-popups allow-popups-to-escape-sandbox" />
        : <span role="status">{error || (emptyBoard ? "导入 HTML 或打开「编辑源码」创建图版。" : "正在排版…")}</span>}</div>
    </div>}
    {error && <p role="alert" className="h5-error">{error}</p>}
    {!editing && <footer className="h5-actions">
      {sheets ? <Button variant="secondary" disabled={!preview || exporting} onClick={() => void exportArticle("draft")}>{transfer === "draft" ? "正在存草稿…" : "切片存入微信草稿"}</Button>
        : <Button variant="secondary" disabled={exporting} onClick={() => { onSelectWechat(selected.wechat); toast.success("已应用配套公众号样式"); onClose() }}>使用配套公众号样式</Button>}
      <Button variant="primary" onClick={() => void exportArticle("file")} disabled={!preview || exporting}>
        {exporting ? <Loader2 size={15} /> : <Download size={15} />}{transfer === "file" ? "正在导出…" : sheets ? "下载微信切片" : "下载 H5"}
      </Button>
    </footer>}
  </dialog>
}

export default function H5Studio(props: H5StudioProps) {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState<{ article: string; html: string } | null>(null)
  const key = props.articleId || props.title
  return <>
    <Button variant="plain" className={props.className} onClick={() => setOpen(true)}>
      <FileCode2 size={15} /><span>H5 排版</span>
    </Button>
    {open && <H5Panel {...props} source={custom?.article === key ? custom.html : ""} setSource={html => setCustom({ article: key, html })} onClose={() => setOpen(false)} />}
  </>
}
