import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { BookOpen, Loader2, X } from "lucide-react"
import { attachClosingComic, comicArticleExcerpt, type ClosingComicPreview } from "../../../shared/closingComic"
import { loadAIConfig } from "../../utils/aiConfig"
import { extractErrorMessage, previewClosingComic, uploadLocalImage } from "../../utils/apiHelpers"
import Button from "../Button/Button"
import { toast } from "../Toast/Toast"
import "./ClosingComic.css"

interface Props {
  articleId: string
  markdown: string
  title: string
  accentColor?: string
  className?: string
  onApply?: (markdown: string) => void | Promise<void>
}

export default function ClosingComic({ articleId, markdown, title, accentColor, className, onApply }: Props) {
  const article = useMemo(() => comicArticleExcerpt(markdown), [markdown])
  const dialog = useRef<HTMLDialogElement>(null)
  const active = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState<"generate" | "apply" | null>(null)
  const [error, setError] = useState("")
  const [preview, setPreview] = useState<ClosingComicPreview | null>(null)
  const savedUrl = useRef("")
  useLayoutEffect(() => {
    const element = dialog.current
    return () => { active.current?.abort(); element?.close() }
  }, [articleId, markdown, title, accentColor])
  useEffect(() => {
    setPreview(null)
    setError("")
    setBusy(null)
    savedUrl.current = ""
  }, [articleId, markdown, title, accentColor])

  async function generate() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy("generate")
    setError("")
    try {
      const next = await previewClosingComic(articleId, { article, title: title.slice(0, 200), accentColor },
        loadAIConfig(), controller.signal)
      if (!controller.signal.aborted) { savedUrl.current = ""; setPreview(next) }
    } catch (err) {
      if (!controller.signal.aborted) setError(extractErrorMessage(err, "漫画生成失败，请重试"))
    } finally {
      if (active.current === controller) { active.current = null; setBusy(null) }
    }
  }

  async function apply() {
    if (!preview || !onApply || active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy("apply")
    setError("")
    try {
      if (!savedUrl.current) {
        const bytes = Uint8Array.from(atob(preview.image.split(",")[1]), c => c.charCodeAt(0))
        const file = new File([bytes], "篇末四格.png", { type: "image/png" })
        const { url } = await uploadLocalImage(file, articleId)
        if (controller.signal.aborted) return
        savedUrl.current = url
      }
      await onApply(attachClosingComic(markdown, savedUrl.current, preview.captions))
      toast.success("漫画已放在文末")
      dialog.current?.close()
    } catch (err) {
      if (!controller.signal.aborted) setError(extractErrorMessage(err, "漫画未能加入正文，请重试"))
    } finally {
      if (active.current === controller) { active.current = null; setBusy(null) }
    }
  }

  const close = () => {
    if (busy === "apply") return
    active.current?.abort()
    dialog.current?.close()
  }
  return <>
    <Button variant="plain" className={className} onClick={() => dialog.current?.showModal()}
      disabled={!articleId || !markdown.trim()}><BookOpen size={14} /><span>篇末漫画</span></Button>
    <dialog className="closing-comic" ref={dialog} aria-label="篇末四格" onCancel={event => { event.preventDefault(); close() }}>
      <header><h2>篇末四格</h2><Button variant="plain" onClick={close} disabled={busy === "apply"} aria-label="关闭篇末漫画"><X size={18} /></Button></header>
      <div className="closing-comic-body">
        {preview ? <img alt={preview.captions.join(" ")} src={preview.image} /> :
          <p>{article.length < 12 ? "再写一些正文，满 12 字后即可生成漫画。" : "把这篇推文的起因、变化和结果画成一页四格漫画。生成后可以先看，再放到文末。"}</p>}
        {busy === "generate" && <p role="status"><Loader2 size={16} /> 正在提炼分镜、绘制线稿…</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        {preview && <a href={preview.image} download="篇末四格.png">下载 PNG</a>}
        <Button variant={preview ? "secondary" : "primary"} disabled={!!busy || article.length < 12}
          onClick={() => void generate()}>{preview ? "重新生成" : "生成四格漫画"}</Button>
        {preview && onApply && <Button variant="primary" disabled={!!busy} onClick={() => void apply()}>{busy === "apply" ? "保存中…" : "放到文末"}</Button>}
      </footer>
    </dialog>
  </>
}
