import { Input, SelectField } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
import {
  ClipboardEvent,
  DragEvent,
  KeyboardEvent,
  RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Copy,
  ExternalLink,
  FileImage,
  FileText,
  Link2,
  Loader2,
  Music2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react'
import WorkspaceLayout from '../../layouts/WorkspaceLayout'
import { toast } from '../../components/Toast/Toast'
import { fetchBlob, fetchJson } from '../../utils/apiHelpers'
import './WeChatMaterials.css'

type MaterialType = 'image' | 'voice' | 'video' | 'news'
type UploadMaterialType = 'image' | 'voice' | 'video'

interface MaterialNewsItem {
  title?: string
  author?: string
  digest?: string
  content?: string
  url?: string
  content_source_url?: string
  thumb_media_id?: string
  thumb_url?: string
}

interface WechatMaterialItem {
  media_id: string
  name?: string
  url?: string
  update_time: number
  content?: {
    news_item?: MaterialNewsItem[]
  }
}

interface MaterialPageResponse {
  items?: WechatMaterialItem[]
  total_count?: number
  item_count?: number
}

interface MaterialDetail {
  media_id: string
  type: MaterialType
  news_item?: MaterialNewsItem[]
  title?: string
  description?: string
  down_url?: string
  content_type?: string
  size?: number
  file_url?: string
}

interface MaterialDropzoneProps {
  accept: string
  file: File | null
  imageOnly?: boolean
  inputRef: RefObject<HTMLInputElement>
  onFile: (file: File | null) => void
}

const WX_STORAGE_KEY = 'wechat_credentials'
const PAGE_SIZE = 20

function getWxHeaders(): Record<string, string> {
  try {
    const raw = localStorage.getItem(WX_STORAGE_KEY)
    if (!raw) return {}
    const { appId, appSecret } = JSON.parse(raw)
    if (!appId || !appSecret) return {}
    return { 'X-Wx-AppId': appId, 'X-Wx-AppSecret': appSecret }
  } catch {
    return {}
  }
}

function hasWxCreds(): boolean {
  try {
    const raw = localStorage.getItem(WX_STORAGE_KEY)
    if (!raw) return false
    const { appId, appSecret } = JSON.parse(raw)
    return !!(appId && appSecret)
  } catch {
    return false
  }
}

function wxImg(url: string | null | undefined): string | null {
  if (!url) return null
  const normalized = url.replace(/^http:\/\/((?:[a-z0-9-]+\.)?(?:mmbiz\.qpic\.cn|mmbiz\.qlogo\.cn|wx\.qlogo\.cn))(?=\/|$)/i, 'https://$1')
  return `/api/wechat/proxy-img?url=${encodeURIComponent(normalized)}`
}

function formatTime(ts: number): string {
  if (!ts) return '—'
  const date = new Date(ts * 1000)
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${month}月${day}日 ${hours}:${minutes}`
}

function formatSize(size?: number): string {
  if (!size) return '—'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(2)} MB`
}

function uploadAccept(type: UploadMaterialType): string {
  if (type === 'image') return 'image/*'
  if (type === 'voice') return '.mp3,.wma,.wav,.amr,audio/*'
  return '.mp4,video/mp4'
}

function materialDisplayName(item: WechatMaterialItem, type: MaterialType): string {
  if (type === 'news') return item.content?.news_item?.[0]?.title || '未命名图文'
  return item.name || '未命名素材'
}

function uploadedImageAlt(file: File | null): string {
  return file?.name.replace(/\.[^.]+$/, '').trim() || '文章正文配图'
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function MaterialDropzone({
  accept,
  file,
  imageOnly = false,
  inputRef,
  onFile,
}: MaterialDropzoneProps) {
  const [dragging, setDragging] = useState(false)

  const acceptFile = useCallback((nextFile: File | null) => {
    if (!nextFile) return
    if (imageOnly && !nextFile.type.startsWith('image/')) {
      toast.warn('请粘贴或拖入图片文件')
      return
    }
    onFile(nextFile)
  }, [imageOnly, onFile])

  const handlePaste = useCallback((event: ClipboardEvent<HTMLDivElement>) => {
    const pastedFile = Array.from(event.clipboardData.files).find(entry => (
      imageOnly ? entry.type.startsWith('image/') : true
    ))
    if (!pastedFile) {
      toast.warn(imageOnly ? '剪贴板中没有图片' : '剪贴板中没有可用文件')
      return
    }
    event.preventDefault()
    acceptFile(pastedFile)
  }, [acceptFile, imageOnly])

  const handleDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    acceptFile(event.dataTransfer.files[0] ?? null)
  }, [acceptFile])

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      inputRef.current?.click()
    }
  }, [inputRef])

  return (
    <div
      className={`wm-dropzone${dragging ? ' is-dragging' : ''}${file ? ' has-file' : ''}`}
      role="button"
      tabIndex={0}
      onClick={event => event.currentTarget.focus()}
      onDoubleClick={() => inputRef.current?.click()}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onDragEnter={event => { event.preventDefault(); setDragging(true) }}
      onDragOver={event => event.preventDefault()}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={handleDrop}
    >
      <Input
        ref={inputRef}
        className="wm-dropzone-input"
        type="file"
        accept={accept}
        onChange={event => acceptFile(event.target.files?.[0] ?? null)}
      />
      <div className="wm-dropzone-icon">
        {file ? <FileImage size={20} /> : <Upload size={20} />}
      </div>
      <div className="wm-dropzone-copy">
        <strong>{file ? file.name : imageOnly ? '粘贴剪贴板图片' : '拖入素材文件'}</strong>
        <span>
          {file
            ? `${formatSize(file.size)} · 可重新粘贴或拖入替换`
            : imageOnly
              ? '点击此处后按 Ctrl+V，或直接拖入图片文件'
              : '直接拖入文件，或双击 / 按 Enter 选择文件'}
        </span>
      </div>
      {file ? (
        <Button variant="plain"
          className="wm-dropzone-clear"
          type="button"
          title="移除文件"
          aria-label="移除文件"
          onClick={event => {
            event.stopPropagation()
            onFile(null)
            if (inputRef.current) inputRef.current.value = ''
          }}
        >
          <X size={14} />
        </Button>
      ) : null}
    </div>
  )
}

async function copyText(text: string, successMessage: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(successMessage)
  } catch {
    toast.warn('复制失败，请手动复制')
  }
}

export default function WeChatMaterials() {
  const navigate = useNavigate()
  const materialFileInputRef = useRef<HTMLInputElement | null>(null)
  const contentFileInputRef = useRef<HTMLInputElement | null>(null)
  const prefetchedPagesRef = useRef(new Map<string, MaterialPageResponse>())
  const prefetchRequestsRef = useRef(new Map<string, Promise<MaterialPageResponse>>())
  const prefetchAttemptsRef = useRef(new Set<string>())

  const [bound, setBound] = useState<boolean | null>(null)
  const [uploadDrawerOpen, setUploadDrawerOpen] = useState(false)
  const [materialType, setMaterialType] = useState<MaterialType>('image')
  const [search, setSearch] = useState('')
  const [items, setItems] = useState<WechatMaterialItem[]>([])
  const [total, setTotal] = useState(0)
  const [countsByType, setCountsByType] = useState<Partial<Record<MaterialType, number>>>({})
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({})

  const [detail, setDetail] = useState<MaterialDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [detailFileUrl, setDetailFileUrl] = useState<string | null>(null)
  const [detailFileLoading, setDetailFileLoading] = useState(false)

  const [uploadType, setUploadType] = useState<UploadMaterialType>('image')
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadIntroduction, setUploadIntroduction] = useState('')
  const [uploading, setUploading] = useState(false)

  const [contentImageFile, setContentImageFile] = useState<File | null>(null)
  const [contentImageUploading, setContentImageUploading] = useState(false)
  const [contentImageUrl, setContentImageUrl] = useState('')
  const contentImageAlt = uploadedImageAlt(contentImageFile)

  const revokeDetailFileUrl = useCallback(() => {
    setDetailFileUrl(prev => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
  }, [])

  useEffect(() => {
    setBound(hasWxCreds())
  }, [])

  useEffect(() => revokeDetailFileUrl, [revokeDetailFileUrl])

  const typeMeta = useMemo(() => ({
    image: { label: '图片', fullLabel: '图片素材', icon: FileImage, empty: '暂无图片素材' },
    voice: { label: '音频', fullLabel: '音频素材', icon: Music2, empty: '暂无音频素材' },
    video: { label: '视频', fullLabel: '视频素材', icon: Video, empty: '暂无视频素材' },
    news:  { label: '图文', fullLabel: '图文素材', icon: FileText, empty: '暂无图文素材' },
  }), [])

  const fetchMaterialPage = useCallback((type: MaterialType, nextOffset: number) => (
    fetchJson<MaterialPageResponse>(
      `/api/wechat/materials?type=${type}&offset=${nextOffset}&count=${PAGE_SIZE}`,
      { headers: getWxHeaders() },
    )
  ), [])

  const fetchMaterials = useCallback(async (nextOffset = 0, replace = false) => {
    setLoading(true)
    setError(null)
    try {
      if (replace) {
        prefetchedPagesRef.current.clear()
        prefetchRequestsRef.current.clear()
        prefetchAttemptsRef.current.clear()
      }
      const pageKey = `${materialType}:${nextOffset}`
      const prefetched = replace ? undefined : prefetchedPagesRef.current.get(pageKey)
      const prefetchRequest = replace ? undefined : prefetchRequestsRef.current.get(pageKey)
      const data = prefetched ?? await (prefetchRequest ?? fetchMaterialPage(materialType, nextOffset))
      prefetchedPagesRef.current.delete(pageKey)
      const nextTotal = data.total_count ?? 0
      setItems(prev => (replace || nextOffset === 0 ? (data.items ?? []) : [...prev, ...(data.items ?? [])]))
      setTotal(nextTotal)
      setCountsByType(prev => ({ ...prev, [materialType]: nextTotal }))
      setOffset(nextOffset + (data.item_count ?? 0))
    } catch (err) {
      setError(err instanceof Error ? err.message : '网络错误')
    } finally {
      setLoading(false)
    }
  }, [fetchMaterialPage, materialType])

  useEffect(() => {
    if (!bound) return
    setItems([])
    setOffset(0)
    setTotal(0)
    setDetail(null)
    setDetailError(null)
    revokeDetailFileUrl()
    fetchMaterials(0, true)
  }, [bound, materialType, fetchMaterials, revokeDetailFileUrl])

  useEffect(() => {
    if (!bound || loading || materialType !== 'image' || offset <= 0 || offset >= total) return

    const pageKey = `${materialType}:${offset}`
    if (prefetchAttemptsRef.current.has(pageKey)) return
    prefetchAttemptsRef.current.add(pageKey)

    const request = fetchMaterialPage(materialType, offset)
    prefetchRequestsRef.current.set(pageKey, request)
    request
      .then(data => {
        prefetchedPagesRef.current.set(pageKey, data)
        for (const item of (data.items ?? []).slice(0, PAGE_SIZE)) {
          const src = wxImg(item.url)
          if (!src) continue
          const image = new Image()
          image.decoding = 'async'
          image.src = src
        }
      })
      .catch(() => {
        prefetchAttemptsRef.current.delete(pageKey)
      })
      .finally(() => {
        prefetchRequestsRef.current.delete(pageKey)
      })
  }, [bound, fetchMaterialPage, loading, materialType, offset, total])

  const openDetail = useCallback(async (item: WechatMaterialItem) => {
    setDetailLoading(true)
    setDetailError(null)
    setDetail(null)
    setDetailFileLoading(false)
    revokeDetailFileUrl()
    try {
      const data = await fetchJson<MaterialDetail>(`/api/wechat/material/${item.media_id}?type=${materialType}`, {
        headers: getWxHeaders(),
      })
      setDetail(data)
      if (data.file_url && (data.type === 'image' || data.type === 'voice')) {
        setDetailFileLoading(true)
        try {
          const blob = await fetchBlob(data.file_url, { headers: getWxHeaders() })
          setDetailFileUrl(URL.createObjectURL(blob))
        } catch (err) {
          setDetailError(err instanceof Error ? err.message : '加载文件失败')
        } finally {
          setDetailFileLoading(false)
        }
      }
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : '获取详情失败')
    } finally {
      setDetailLoading(false)
    }
  }, [materialType, revokeDetailFileUrl])

  const handleDelete = useCallback(async (item: WechatMaterialItem) => {
    const label = materialDisplayName(item, materialType)
    if (!window.confirm(`确定删除素材「${label}」？`)) return
    setDeleting(item.media_id)
    try {
      await fetchJson(`/api/wechat/material/${item.media_id}`, {
        method: 'DELETE',
        headers: getWxHeaders(),
      })
      setItems(prev => prev.filter(entry => entry.media_id !== item.media_id))
      setTotal(prev => {
        const next = Math.max(0, prev - 1)
        setCountsByType(counts => ({ ...counts, [materialType]: next }))
        return next
      })
      setDetail(prev => {
        if (prev?.media_id === item.media_id) {
          revokeDetailFileUrl()
          return null
        }
        return prev
      })
      toast.success('素材已删除')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setDeleting(null)
    }
  }, [materialType, revokeDetailFileUrl])

  const handleUploadMaterial = useCallback(async () => {
    if (!uploadFile) {
      toast.warn('请先选择素材文件')
      return
    }

    setUploading(true)
    try {
      const form = new FormData()
      form.append('media', uploadFile)
      form.append('type', uploadType)
      if (uploadType === 'video') {
        form.append('title', uploadTitle.trim())
        form.append('introduction', uploadIntroduction.trim())
      }

      const data = await fetchJson<{ media_id: string; url?: string }>('/api/wechat/material/upload', {
        method: 'POST',
        headers: getWxHeaders(),
        body: form,
      })

      toast.success(`永久素材上传成功：${data.media_id}`)
      setUploadFile(null)
      setUploadTitle('')
      setUploadIntroduction('')
      if (materialFileInputRef.current) materialFileInputRef.current.value = ''
      if (materialType === uploadType) fetchMaterials(0, true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }, [fetchMaterials, materialType, uploadFile, uploadIntroduction, uploadTitle, uploadType])

  const handleUploadContentImage = useCallback(async () => {
    if (!contentImageFile) {
      toast.warn('请先选择正文图片')
      return
    }

    setContentImageUploading(true)
    try {
      const form = new FormData()
      form.append('media', contentImageFile)
      const data = await fetchJson<{ url: string }>('/api/wechat/content-image/upload', {
        method: 'POST',
        headers: getWxHeaders(),
        body: form,
      })
      setContentImageUrl(data.url)
      toast.success('正文图片已上传到微信')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败')
    } finally {
      setContentImageUploading(false)
    }
  }, [contentImageFile])

  const handlePageDragEnter = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (Array.from(event.dataTransfer.types).includes('Files')) {
      setUploadDrawerOpen(true)
    }
  }, [])

  const filteredItems = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return items
    return items.filter(item => {
      const firstNews = item.content?.news_item?.[0]
      const haystack = [
        item.media_id,
        item.name,
        item.url,
        firstNews?.title,
        firstNews?.author,
        firstNews?.digest,
      ]
        .filter(Boolean)
        .join('\n')
        .toLowerCase()
      return haystack.includes(keyword)
    })
  }, [items, search])

  if (bound === false) {
    return (
      <WorkspaceLayout activePath="/wechat/materials" breadcrumb="公众号素材">
        <main className="ws-page wm-page">
          <header className="ws-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">公众号素材</h1>
              <p className="ws-page-sub">查看微信素材，区分正文图片和永久素材。</p>
            </div>
          </header>
          <div className="wm-empty ws-surface-card">
            <img className="wm-empty-art" src="/assets/ui/empty-desk.webp" alt="" aria-hidden="true" />
            <h2 className="wm-empty-title">先连接微信公众号</h2>
            <p className="wm-empty-desc">绑定公众号 AppID 与 AppSecret 后，即可直接上传正文插图、管理永久图片/音视频与图文素材。</p>
            <Button variant="brand" onClick={() => navigate('/account')}>前往连接公众号</Button>
          </div>
        </main>
      </WorkspaceLayout>
    )
  }

  const EmptyIcon = typeMeta[materialType].icon
  const canOpenDetailFile = !!detailFileUrl && !detailFileLoading
  const selectedMaterialName = detail ? materialDisplayName({
    media_id: detail.media_id,
    name: detail.title,
    update_time: 0,
    content: detail.news_item ? { news_item: detail.news_item } : undefined,
  }, detail.type) : ''

  return (
    <WorkspaceLayout activePath="/wechat/materials" breadcrumb="公众号素材">
      <div className="wm-root" onDragEnter={handlePageDragEnter}>
        <main className="ws-page wm-main">
          <header className="ws-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">公众号素材</h1>
              <p className="ws-page-sub">查看微信素材，区分正文图片和永久素材。</p>
            </div>
            <div className="ws-page-actions">
              <Button variant="secondary" onClick={() => navigate('/drafts')}>
                <FileText size={14} />
                微信草稿
              </Button>
              <Button variant="secondary" disabled={loading} onClick={() => fetchMaterials(0, true)}>
                <RefreshCw size={14} className={loading ? 'wm-spin' : ''} />
                刷新
              </Button>
              <Button
                variant="brand"
                onClick={() => setUploadDrawerOpen(open => !open)}
                aria-expanded={uploadDrawerOpen}
              >
                {uploadDrawerOpen ? <X size={14} /> : <Plus size={14} />}
                {uploadDrawerOpen ? '收起上传面板' : '上传素材'}
              </Button>
            </div>
          </header>

          {/* ── 可折叠上传抽屉（默认收起，点击「上传素材」或拖入文件自动展开） ── */}
          {uploadDrawerOpen ? (
            <section className="wm-upload-drawer ws-surface-card" aria-label="上传素材">
              <div className="wm-drawer-head">
                <div>
                  <h2>上传素材</h2>
                  <p>支持直接粘贴剪贴板图片或拖入文件，自动区分正文插图与永久素材。</p>
                </div>
                <Button variant="secondary" onClick={() => setUploadDrawerOpen(false)}>
                  <X size={14} />
                  收起上传面板
                </Button>
              </div>

              <div className="wm-tool-grid">
                <article className="wm-panel">
                  <div className="wm-panel-head">
                    <div>
                      <h3>正文图片</h3>
                      <p>用于文章内插图，上传后直接复制微信图片 URL。</p>
                    </div>
                    <span className="wm-panel-tag">不占永久配额</span>
                  </div>
                  <div className="wm-upload-stack">
                    <MaterialDropzone
                      accept="image/*"
                      file={contentImageFile}
                      imageOnly
                      inputRef={contentFileInputRef}
                      onFile={setContentImageFile}
                    />
                    <div className="wm-upload-footer">
                      <span>支持 JPG、PNG，服务端会自动压缩到微信要求</span>
                      <Button variant="brand" disabled={contentImageUploading || !contentImageFile} onClick={handleUploadContentImage}>
                        {contentImageUploading ? <Loader2 size={14} className="wm-spin" /> : <Upload size={14} />}
                        {contentImageUploading ? '上传中...' : '上传正文图片'}
                      </Button>
                    </div>
                  </div>
                  {contentImageUrl ? (
                    <div className="wm-result">
                      <div className="wm-result-head">
                        <span>微信正文图片 URL</span>
                        <Button variant="plain" className="wm-chip-btn" onClick={() => setContentImageUrl('')}>
                          <X size={13} />
                          清空
                        </Button>
                      </div>
                      <code>{contentImageUrl}</code>
                      <div className="wm-action-row">
                        <Button variant="plain" className="wm-chip-btn" onClick={() => copyText(contentImageUrl, '已复制正文图片 URL')}>
                          <Link2 size={13} />
                          复制 URL
                        </Button>
                        <Button variant="plain" className="wm-chip-btn" onClick={() => copyText(`![${contentImageAlt.replace(/[[\]]/g, '')}](${contentImageUrl})`, '已复制 Markdown 图片语法')}>
                          <Copy size={13} />
                          复制 Markdown
                        </Button>
                        <Button variant="plain" className="wm-chip-btn" onClick={() => copyText(`<img src="${contentImageUrl}" alt="${escapeHtmlAttribute(contentImageAlt)}" />`, '已复制 HTML 图片代码')}>
                          <Copy size={13} />
                          复制 HTML
                        </Button>
                        <a className="wm-chip-btn" href={contentImageUrl} target="_blank" rel="noreferrer">
                          <ExternalLink size={13} />
                          打开图片
                        </a>
                      </div>
                    </div>
                  ) : null}
                </article>

                <article className="wm-panel">
                  <div className="wm-panel-head">
                    <div>
                      <h3>永久素材</h3>
                      <p>用于封面、缩略图、音频和视频，上传后可复制 media_id。</p>
                    </div>
                    <label className="wm-inline-select">
                      <span className="wm-sr-only">素材类型</span>
                      <SelectField
                        value={uploadType}
                        aria-label="永久素材类型"
                        onChange={e => {
                          setUploadType(e.target.value as UploadMaterialType)
                          setUploadFile(null)
                          if (materialFileInputRef.current) materialFileInputRef.current.value = ''
                        }}
                      >
                        <option value="image">图片</option>
                        <option value="voice">音频</option>
                        <option value="video">视频</option>
                      </SelectField>
                    </label>
                  </div>
                  <div className="wm-upload-stack">
                    <MaterialDropzone
                      accept={uploadAccept(uploadType)}
                      file={uploadFile}
                      imageOnly={uploadType === 'image'}
                      inputRef={materialFileInputRef}
                      onFile={setUploadFile}
                    />
                    {uploadType === 'video' ? (
                      <div className="wm-form-grid">
                        <label className="wm-field">
                          <span>视频标题</span>
                          <Input
                            type="text"
                            value={uploadTitle}
                            onChange={e => setUploadTitle(e.target.value)}
                            placeholder="填写视频标题"
                          />
                        </label>
                        <label className="wm-field">
                          <span>视频简介</span>
                          <Input
                            type="text"
                            value={uploadIntroduction}
                            onChange={e => setUploadIntroduction(e.target.value)}
                            placeholder="填写视频简介"
                          />
                        </label>
                      </div>
                    ) : null}
                    <div className="wm-upload-footer">
                      <span>上传成功后会同步出现在下方素材库中</span>
                      <Button variant="brand" disabled={uploading || !uploadFile} onClick={handleUploadMaterial}>
                        {uploading ? <Loader2 size={14} className="wm-spin" /> : <Upload size={14} />}
                        {uploading ? '上传中...' : '上传永久素材'}
                      </Button>
                    </div>
                  </div>
                </article>
              </div>
            </section>
          ) : null}

          {error ? (
            <div className="wm-error-bar">
              <span>{error}</span>
              <Button variant="plain" onClick={() => fetchMaterials(0, true)}>重试</Button>
            </div>
          ) : null}

          {/* ── 首屏顶部即刻呈现的「素材库」画廊卡片 ── */}
          <section className="wm-board ws-surface-card" aria-label="素材库">
            <div className="wm-board-head">
              <div className="wm-board-title-row">
                <h2>素材库</h2>
                <span className="wm-connected-pill">公众号已连接</span>
              </div>
              <div className="wm-type-tabs" role="tablist" aria-label="素材类型">
                {(Object.keys(typeMeta) as MaterialType[]).map(type => {
                  const count = countsByType[type]
                  return (
                    <Button
                      variant="plain"
                      key={type}
                      role="tab"
                      aria-selected={materialType === type}
                      className={`wm-type-tab ${materialType === type ? 'is-active' : ''}`}
                      onClick={() => setMaterialType(type)}
                    >
                      <span>{typeMeta[type].label}</span>
                      {typeof count === 'number' ? (
                        <span className="wm-tab-count">{count}</span>
                      ) : null}
                    </Button>
                  )
                })}
              </div>
            </div>

            <div className="wm-board-toolbar">
              <label className="wm-search">
                <Search size={14} />
                <Input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="按标题或文件名搜索…"
                  aria-label="搜索素材"
                />
                {search ? (
                  <Button
                    variant="plain"
                    className="wm-search-clear"
                    title="清除搜索"
                    aria-label="清除搜索"
                    onClick={() => setSearch('')}
                  >
                    <X size={13} />
                  </Button>
                ) : null}
              </label>

              <div className="wm-toolbar-right">
                <span className="wm-toolbar-meta">
                  已加载 {items.length} / {total || 0} 个{search.trim() ? ` · 命中 ${filteredItems.length} 个` : ''}
                </span>
                <span className="wm-scope-badge">永久素材</span>
              </div>
            </div>

            {detail ? (
              <section className="wm-detail-strip">
                <div className="wm-detail-strip-head">
                  <div>
                    <div className="wm-section-title">已选素材</div>
                    <div className="wm-section-desc">{selectedMaterialName || detail.media_id}</div>
                  </div>
                  <Button variant="plain" className="wm-icon-btn" aria-label="关闭素材详情" onClick={() => { setDetail(null); setDetailError(null); revokeDetailFileUrl() }}>
                    <X size={14} />
                  </Button>
                </div>
                <div className="wm-detail-grid">
                  <div className="wm-detail-meta">
                    <div className="wm-detail-row">
                      <span>素材类型</span>
                      <strong>{typeMeta[detail.type].fullLabel}</strong>
                    </div>
                    <div className="wm-detail-row">
                      <span>Media ID</span>
                      <code>{detail.media_id}</code>
                    </div>
                    <div className="wm-action-row">
                      <Button variant="plain" className="wm-chip-btn" onClick={() => copyText(detail.media_id, '已复制 media_id')}>
                        <Copy size={13} />
                        复制 media_id
                      </Button>
                      {(detail.type === 'image' || detail.type === 'voice') ? (
                        <Button variant="plain"
                          className="wm-chip-btn"
                          disabled={!canOpenDetailFile}
                          onClick={() => {
                            if (!detailFileUrl) return
                            window.open(detailFileUrl, '_blank', 'noopener,noreferrer')
                          }}
                        >
                          {detailFileLoading ? <Loader2 size={13} className="wm-spin" /> : <ExternalLink size={13} />}
                          {detailFileLoading ? '加载中...' : '打开文件'}
                        </Button>
                      ) : null}
                      {detail.down_url ? (
                        <a className="wm-chip-btn" href={detail.down_url} target="_blank" rel="noreferrer">
                          <ExternalLink size={13} />
                          下载视频
                        </a>
                      ) : null}
                    </div>
                  </div>

                  <div className="wm-detail-preview-card">
                    {(detail.type === 'image' || detail.type === 'voice') ? (
                      <>
                        <div className="wm-detail-row">
                          <span>内容类型</span>
                          <strong>{detail.content_type || '—'}</strong>
                        </div>
                        <div className="wm-detail-row">
                          <span>文件大小</span>
                          <strong>{formatSize(detail.size)}</strong>
                        </div>
                        {detailFileUrl && detail.type === 'image' ? (
                          <img className="wm-detail-preview" src={detailFileUrl} alt={`${selectedMaterialName || detail.media_id}图片素材详情`} />
                        ) : null}
                        {detailFileUrl && detail.type === 'voice' ? (
                          <audio className="wm-audio-player" controls src={detailFileUrl} />
                        ) : null}
                      </>
                    ) : null}

                    {detail.type === 'video' ? (
                      <>
                        <div className="wm-detail-row">
                          <span>标题</span>
                          <strong>{detail.title || '—'}</strong>
                        </div>
                        <div className="wm-detail-row">
                          <span>描述</span>
                          <strong>{detail.description || '—'}</strong>
                        </div>
                      </>
                    ) : null}

                    {detail.type === 'news' ? (
                      <div className="wm-news-list">
                        {(detail.news_item ?? []).map((entry, index) => (
                          <article key={`${detail.media_id}-${index}`} className="wm-news-card">
                            <div className="wm-news-title">{entry.title || `图文 ${index + 1}`}</div>
                            <div className="wm-news-meta">
                              <span>作者：{entry.author || '—'}</span>
                              {entry.url ? (
                                <a href={entry.url} target="_blank" rel="noreferrer">查看文章</a>
                              ) : null}
                            </div>
                            {entry.thumb_url ? (
                              <img className="wm-news-thumb" src={wxImg(entry.thumb_url) || entry.thumb_url} alt={`《${entry.title || `图文 ${index + 1}`}》封面`} />
                            ) : null}
                            {entry.digest ? <p className="wm-news-digest">{entry.digest}</p> : null}
                          </article>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              </section>
            ) : null}

            <div className="wm-list-panel">
              {detailLoading ? (
                <div className="wm-loading">
                  <Loader2 size={18} className="wm-spin" />
                  <span>正在加载详情...</span>
                </div>
              ) : detailError ? (
                <div className="wm-empty-card">
                  <h3>详情加载失败</h3>
                  <p>{detailError}</p>
                </div>
              ) : loading && items.length === 0 ? (
                <div className="wm-loading">
                  <Loader2 size={18} className="wm-spin" />
                  <span>正在拉取素材...</span>
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="wm-empty-card">
                  <div className="wm-empty-icon"><EmptyIcon size={24} /></div>
                  <h3>{items.length === 0 ? typeMeta[materialType].empty : '没有匹配的素材'}</h3>
                  <p>{items.length === 0 ? '点击右上角「上传素材」直接上传，或去公众号后台同步后回来查看。' : '换个关键词试试，或者切换素材类型。'}</p>
                  {items.length === 0 ? (
                    <Button variant="brand" onClick={() => setUploadDrawerOpen(true)}>
                      <Plus size={14} />
                      上传素材
                    </Button>
                  ) : null}
                </div>
              ) : materialType === 'image' ? (
                <div className="wm-image-grid">
                  {filteredItems.map(item => (
                    <article key={item.media_id} className="wm-image-card">
                      <Button variant="plain" className="wm-image-frame" onClick={() => openDetail(item)}>
                        {item.url && !brokenImages[item.media_id] ? (
                          <img
                            src={wxImg(item.url) || item.url}
                            alt={`${item.name || item.media_id}图片素材预览`}
                            loading="lazy"
                            onError={() => setBrokenImages(prev => (prev[item.media_id] ? prev : { ...prev, [item.media_id]: true }))}
                          />
                        ) : (
                          <div className="wm-image-placeholder">
                            <FileImage size={24} />
                            <span>{item.name || '预览暂不可用'}</span>
                          </div>
                        )}
                      </Button>
                      <div className="wm-card-body">
                        <div className="wm-card-title" title={item.name || item.media_id}>
                          {item.name || '未命名图片'}
                        </div>
                        <div className="wm-card-meta">
                          永久图片 · {formatTime(item.update_time)}
                        </div>
                        <div className="wm-card-actions">
                          <Button variant="plain" className="wm-card-primary-link" onClick={() => openDetail(item)}>
                            查看素材
                          </Button>
                          <div className="wm-card-sub-actions">
                            <Button
                              variant="plain"
                              className="wm-card-text-btn"
                              onClick={() => copyText(item.media_id, '已复制 media_id')}
                              title={`复制 ID：${item.media_id}`}
                            >
                              复制 ID
                            </Button>
                            {item.url ? (
                              <Button
                                variant="plain"
                                className="wm-card-icon-btn"
                                title="复制图片 URL"
                                aria-label="复制图片 URL"
                                onClick={() => {
                                  if (!item.url) return
                                  copyText(item.url, '已复制图片 URL')
                                }}
                              >
                                <Link2 size={13} />
                              </Button>
                            ) : null}
                            <Button
                              variant="plain"
                              className="wm-card-delete-btn"
                              disabled={deleting === item.media_id}
                              onClick={() => handleDelete(item)}
                              title="删除素材"
                              aria-label={`删除：${item.name || item.media_id}`}
                            >
                              {deleting === item.media_id ? <Loader2 size={13} className="wm-spin" /> : <Trash2 size={13} />}
                            </Button>
                          </div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="wm-list">
                  {filteredItems.map(item => {
                    const firstNews = item.content?.news_item?.[0]
                    const title = materialDisplayName(item, materialType)
                    const subtitle = materialType === 'news'
                      ? `${item.content?.news_item?.length ?? 0} 篇文章 · ${formatTime(item.update_time)}`
                      : `${typeMeta[materialType].fullLabel} · ${formatTime(item.update_time)}`

                    return (
                      <article key={item.media_id} className="wm-list-row">
                        <div className="wm-list-main">
                          <div className="wm-list-title">{title}</div>
                          <div className="wm-list-subtitle">{subtitle}</div>
                          {firstNews?.digest ? <div className="wm-list-digest">{firstNews.digest}</div> : null}
                        </div>
                        <div className="wm-list-actions">
                          <Button variant="plain" className="wm-card-primary-link" onClick={() => openDetail(item)}>
                            查看素材
                          </Button>
                          <Button variant="plain" className="wm-card-text-btn" onClick={() => copyText(item.media_id, '已复制 media_id')}>
                            复制 ID
                          </Button>
                          <Button
                            variant="plain"
                            className="wm-card-delete-btn"
                            disabled={deleting === item.media_id}
                            onClick={() => handleDelete(item)}
                            title="删除素材"
                            aria-label={`删除：${title}`}
                          >
                            {deleting === item.media_id ? <Loader2 size={13} className="wm-spin" /> : <Trash2 size={13} />}
                          </Button>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}

              {items.length < total ? (
                <div className="wm-load-more">
                  <Button variant="secondary" disabled={loading} onClick={() => fetchMaterials(offset, false)}>
                    {loading ? <Loader2 size={14} className="wm-spin" /> : null}
                    加载更多（还有 {total - items.length} 个）
                  </Button>
                </div>
              ) : null}
            </div>

            <footer className="wm-board-footer">
              <span>图片和永久素材通过微信账号管理。</span>
              <Button variant="plain" className="wm-footer-link" onClick={() => navigate('/account')}>
                账号连接
              </Button>
            </footer>
          </section>
        </main>
      </div>
    </WorkspaceLayout>
  )
}
