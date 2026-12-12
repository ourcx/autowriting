import { Input } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  RefreshCw, FileText, Clock, Layers,
  ExternalLink, Link2, Download, Loader2, Trash2,
  Send, Image, BookOpen, BarChart2, ChevronRight, X, ShieldCheck, Search,
} from 'lucide-react'
import { toast } from '../../components/Toast/Toast'
import WorkspaceLayout from '../../layouts/WorkspaceLayout'
import { fetchJson, publishWechatDraft, saveArticle } from '../../utils/apiHelpers'
import {
  hasWechatAnalyticsCookies,
  loadWechatAnalyticsCookies,
  loadWechatPublishOptions,
  saveWechatPublishOptions,
} from '../../utils/accountBindings'
import { useAuth } from '../../store/useAuth'
import type { WechatBrowserPublishOptions, WechatCommentMode } from '../../../shared/wechatPublish'
import { articleEditorUrl } from '../../utils/articleNavigation'
import './WeChatDrafts.css'

/* ── HTML → Markdown（导入用）── */
function htmlToMarkdown(html: string): string {
  const tmp = document.createElement('div')
  tmp.innerHTML = html
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || ''
    const el  = node as HTMLElement
    const tag = el.tagName?.toLowerCase()
    const ch  = Array.from(el.childNodes).map(walk).join('')
    if (!ch.trim()) return ''
    if (['h1','h2','h3','h4'].includes(tag)) return `\n${'#'.repeat(parseInt(tag[1]))} ${ch.trim()}\n`
    if (tag === 'p' || tag === 'section') return `\n${ch.trim()}\n`
    if (tag === 'li')   return `- ${ch.trim()}\n`
    if (tag === 'br')   return '\n'
    if (tag === 'strong' || tag === 'b') return `**${ch}**`
    if (tag === 'em'    || tag === 'i')  return `*${ch}*`
    return ch
  }
  return walk(tmp).replace(/\n{3,}/g, '\n\n').trim()
}

/* ── 微信图片通过服务端代理访问（绕过防盗链，并将微信 API 返回的 http 链接升为 https）── */
function wxImg(url: string | null | undefined): string | null {
  if (!url) return null
  const normalized = url.replace(/^http:\/\/((?:[a-z0-9-]+\.)?(?:mmbiz\.qpic\.cn|mmbiz\.qlogo\.cn|wx\.qlogo\.cn))(?=\/|$)/i, 'https://$1')
  return `/api/wechat/proxy-img?url=${encodeURIComponent(normalized)}`
}

/* ── 从 localStorage 读取公众号凭据，生成请求 Header ── */
const WX_STORAGE_KEY = 'wechat_credentials'
function getWxHeaders(): Record<string, string> {
  try {
    const raw = localStorage.getItem(WX_STORAGE_KEY)
    if (!raw) return {}
    const { appId, appSecret } = JSON.parse(raw)
    if (!appId || !appSecret) return {}
    return { 'X-Wx-AppId': appId, 'X-Wx-AppSecret': appSecret }
  } catch { return {} }
}
function hasWxCreds(): boolean {
  try {
    const raw = localStorage.getItem(WX_STORAGE_KEY)
    if (!raw) return false
    const { appId, appSecret } = JSON.parse(raw)
    return !!(appId && appSecret)
  } catch { return false }
}

/* ── 类型定义 ── */
interface DraftItem {
  media_id:    string
  update_time: number
  title:       string
  digest:      string
  thumb_url:   string | null
  url:         string | null
  count:       number
}

interface PublishedItem {
  article_id:  string
  update_time: number
  title:       string
  digest:      string
  thumb_url:   string | null
  url:         string | null
  count:       number
}

interface MaterialItem {
  media_id:    string
  name:        string
  update_time: number
  url:         string
}

interface ArticleStat {
  title:     string
  url:       string | null
  read_num:  number
  share_num: number
  date:      string
}

type TabId = 'drafts' | 'published' | 'materials'

const PAGE_SIZE = 10

function formatTime(ts: number): string {
  if (!ts) return '—'
  const d    = new Date(ts * 1000)
  const diff = Date.now() - d.getTime()
  if (diff < 60_000)     return '刚刚'
  if (diff < 3_600_000)  return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 604_800_000)return `${Math.floor(diff / 86_400_000)} 天前`
  return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit', year: 'numeric' })
}


/* ══════════════════════════════════════════════
   主组件
══════════════════════════════════════════════ */
export default function WeChatDrafts() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [tab, setTab]   = useState<TabId>('drafts')
  const [bound, setBound] = useState<boolean | null>(null)
  const [publishTarget, setPublishTarget] = useState<{ item: DraftItem; index: number } | null>(null)
  const [publishOptions, setPublishOptions] = useState<WechatBrowserPublishOptions | null>(null)

  /* ── 草稿箱 state ── */
  const [drafts,       setDrafts]       = useState<DraftItem[]>([])
  const [draftTotal,   setDraftTotal]   = useState(0)
  const [draftOffset,  setDraftOffset]  = useState(0)
  const [draftLoading, setDraftLoading] = useState(false)
  const [draftError,   setDraftError]   = useState<string | null>(null)
  const [importing,    setImporting]    = useState<string | null>(null)
  const [deleting,     setDeleting]     = useState<string | null>(null)
  const [publishing,   setPublishing]   = useState<string | null>(null)

  /* ── 已发布 state ── */
  const [pubItems,      setPubItems]      = useState<PublishedItem[]>([])
  const [pubTotal,      setPubTotal]      = useState(0)
  const [pubOffset,     setPubOffset]     = useState(0)
  const [pubLoading,    setPubLoading]    = useState(false)
  const [pubError,      setPubError]      = useState<string | null>(null)
  const [pubNoAuth,     setPubNoAuth]     = useState(false)   // 48001 权限不足
  const [pubLoaded,     setPubLoaded]     = useState(false)
  const [statsMap,      setStatsMap]      = useState<Record<string, ArticleStat>>({})
  const [statsLoading,  setStatsLoading]  = useState(false)

  /* ── 素材库 state ── */
  const [matItems,   setMatItems]   = useState<MaterialItem[]>([])
  const [matTotal,   setMatTotal]   = useState(0)
  const [matOffset,  setMatOffset]  = useState(0)
  const [matLoading, setMatLoading] = useState(false)
  const [matError,   setMatError]   = useState<string | null>(null)
  const [matLoaded,  setMatLoaded]  = useState(false)
  const [matDeleting,setMatDeleting]= useState<string | null>(null)
  const [matType,    setMatType]    = useState<'image'|'voice'|'video'>('image')
  const prevMatType = useRef(matType)

  /* ── 绑定状态检查（从 localStorage 读取，不走服务器）── */
  useEffect(() => {
    setBound(hasWxCreds())
  }, [])

  useEffect(() => {
    if (user) setPublishOptions(loadWechatPublishOptions(user.id))
  }, [user])

  /* ══ 草稿箱 ══ */
  const fetchDrafts = useCallback(async (off: number) => {
    setDraftLoading(true)
    setDraftError(null)
    try {
      const d = await fetchJson<{ items: DraftItem[]; total_count: number; item_count: number }>(
        `/api/wechat/drafts?offset=${off}&count=${PAGE_SIZE}`,
        { headers: getWxHeaders() },
      )
      if (off === 0) setDrafts(d.items)
      else           setDrafts(prev => [...prev, ...d.items])
      setDraftTotal(d.total_count)
      setDraftOffset(off + d.item_count)
    } catch (e) {
      setDraftError(e instanceof Error ? e.message : '网络错误')
    } finally { setDraftLoading(false) }
  }, [])

  useEffect(() => { if (bound) fetchDrafts(0) }, [bound, fetchDrafts])

  /* 导入 */
  const handleImport = async (item: DraftItem) => {
    if (importing) return
    setImporting(item.media_id)
    try {
      const d = await fetchJson<{ content?: string }>(`/api/wechat/draft/${item.media_id}`, {
        headers: getWxHeaders(),
      })
      const mdContent = d.content ? htmlToMarkdown(d.content) : ''
      const dateStr   = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      const slug      = item.title.replace(/[^\w\u4e00-\u9fff]/g, '').substring(0, 20)
      const articleId = `${dateStr}-${slug || Date.now()}` // eslint-disable-line react-hooks/purity
      await saveArticle(articleId, {
        title: item.title,
        task: `# 从微信草稿箱导入\n\n原草稿标题：${item.title}`,
        materials: '',
        article: mdContent,
      })
      toast.success(`「${item.title}」已导入编辑器`)
      navigate(articleEditorUrl(articleId, { title: item.title }))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '导入失败')
    } finally { setImporting(null) }
  }

  /* 删除草稿 */
  const handleDeleteDraft = async (item: DraftItem) => {
    if (!confirm(`确定删除草稿「${item.title}」？此操作不可撤销。`)) return
    setDeleting(item.media_id)
    try {
      await fetchJson(`/api/wechat/draft/${item.media_id}`, {
        method: 'DELETE',
        headers: getWxHeaders(),
      })
      setDrafts(prev => prev.filter(x => x.media_id !== item.media_id))
      setDraftTotal(t => t - 1)
      toast.success(`草稿「${item.title}」已删除`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败')
    } finally { setDeleting(null) }
  }

  /* 浏览器发布草稿 */
  const openPublishDialog = (item: DraftItem, index: number) => {
    if (!user || !hasWechatAnalyticsCookies(user.id)) {
      toast.warn('请先绑定微信后台 Cookie，自动发布需要登录态', {
        action: { label: '去绑定', onClick: () => navigate('/account') },
      })
      return
    }
    setPublishTarget({ item, index })
  }

  const updatePublishOption = <K extends keyof WechatBrowserPublishOptions>(
    key: K,
    value: WechatBrowserPublishOptions[K],
  ) => {
    setPublishOptions(previous => previous ? { ...previous, [key]: value } : previous)
  }

  const selectCommentMode = (commentMode: WechatCommentMode) => {
    updatePublishOption('commentMode', commentMode)
  }

  const handlePublishDraft = async () => {
    if (!user || !publishTarget || !publishOptions) return
    const cookies = loadWechatAnalyticsCookies(user.id)
    if (!cookies) {
      toast.error('微信后台 Cookie 不存在，请重新绑定')
      return
    }
    const { item, index } = publishTarget
    saveWechatPublishOptions(user.id, publishOptions)
    setPublishing(item.media_id)
    try {
      const result = await publishWechatDraft({
        mediaId: item.media_id,
        index,
        cookies,
        options: publishOptions,
      }, getWxHeaders())
      setPublishTarget(null)
      toast.success(
        result.status === 'reviewing'
          ? `「${item.title}」已提交微信审核`
          : `「${item.title}」已确认发表`,
        {
          duration: 0,
          action: { label: '查看后台', onClick: () => window.open('https://mp.weixin.qq.com', '_blank') },
        },
      )
      setDraftOffset(0)
      await fetchDrafts(0)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '发布失败')
    } finally { setPublishing(null) }
  }

  /* ══ 已发布文章 ══ */
  const fetchPublished = useCallback(async (off: number) => {
    setPubLoading(true)
    setPubError(null)
    setPubNoAuth(false)
    try {
      const d = await fetchJson<{ items: PublishedItem[]; total_count: number; item_count: number }>(
        `/api/wechat/published?offset=${off}&count=${PAGE_SIZE}`,
        { headers: getWxHeaders() },
      )
      if (off === 0) setPubItems(d.items)
      else           setPubItems(prev => [...prev, ...d.items])
      setPubTotal(d.total_count)
      setPubOffset(off + d.item_count)
      setPubLoaded(true)
    } catch (e) {
      const message = e instanceof Error ? e.message : '网络错误'
      if (message.includes('48001')) setPubNoAuth(true)
      else setPubError(message)
    } finally { setPubLoading(false) }
  }, [])

  /* 阅读统计 */
  const fetchStats = useCallback(async () => {
    setStatsLoading(true)
    try {
      const d = await fetchJson<{ articles?: ArticleStat[] }>('/api/wechat/article-stats', {
        headers: getWxHeaders(),
      })
      const map: Record<string, ArticleStat> = {}
      for (const a of (d.articles ?? [])) {
        if (a.title) map[a.title] = a
      }
      setStatsMap(map)
    } catch { /* 统计接口报错不影响主功能 */ }
    finally { setStatsLoading(false) }
  }, [])

  useEffect(() => {
    if (tab === 'published' && bound && !pubLoaded) {
      fetchPublished(0)
      fetchStats()
    }
  }, [tab, bound, pubLoaded, fetchPublished, fetchStats])

  /* ══ 素材库 ══ */
  const fetchMaterials = useCallback(async (off: number, type: string) => {
    setMatLoading(true)
    setMatError(null)
    try {
      const d = await fetchJson<{ items: MaterialItem[]; total_count: number; item_count: number }>(
        `/api/wechat/materials?type=${type}&offset=${off}&count=20`,
        { headers: getWxHeaders() },
      )
      if (off === 0) setMatItems(d.items)
      else           setMatItems(prev => [...prev, ...d.items])
      setMatTotal(d.total_count)
      setMatOffset(off + d.item_count)
      setMatLoaded(true)
    } catch (e) {
      setMatError(e instanceof Error ? e.message : '网络错误')
    } finally { setMatLoading(false) }
  }, [])

  useEffect(() => {
    if (tab === 'materials' && bound) {
      if (!matLoaded || prevMatType.current !== matType) {
        prevMatType.current = matType
        setMatLoaded(false)
        setMatItems([])
        setMatOffset(0)
        fetchMaterials(0, matType)
      }
    }
  }, [tab, bound, matType, matLoaded, fetchMaterials])

  const handleDeleteMaterial = async (item: MaterialItem) => {
    if (!confirm(`确定删除素材「${item.name}」？此操作不可撤销。`)) return
    setMatDeleting(item.media_id)
    try {
      await fetchJson(`/api/wechat/material/${item.media_id}`, {
        method: 'DELETE',
        headers: getWxHeaders(),
      })
      setMatItems(prev => prev.filter(x => x.media_id !== item.media_id))
      setMatTotal(t => t - 1)
      toast.success(`素材「${item.name}」已删除`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败')
    } finally { setMatDeleting(null) }
  }

  /* ── 搜索过滤 & 失效缩略图兜底 ── */
  const [searchQuery, setSearchQuery] = useState('')
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({})

  /* ── 未绑定 ── */
  if (bound === false) {
    return (
      <WorkspaceLayout activePath="/drafts" breadcrumb="微信草稿">
        <main className="ws-page wd-page">
          <header className="ws-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">微信草稿</h1>
              <p className="ws-page-sub">确认同步结果后再决定是否发表；已发布文章与永久素材也在这里管理。</p>
            </div>
          </header>
          <div className="wd-empty ws-surface-card">
            <img className="wd-empty-art" src="/assets/ui/publish-still-life.webp" alt="" aria-hidden="true" />
            <h2 className="wd-empty-title">先连接微信公众号</h2>
            <p className="wd-empty-desc">绑定公众号 AppID 与 AppSecret 后，即可同步和核对微信草稿箱、已发布文章及永久素材。</p>
            <Button variant="plain" className="wd-goto-btn" onClick={() => navigate('/account')}>前往连接公众号</Button>
          </div>
        </main>
      </WorkspaceLayout>
    )
  }

  /* ── Tab 内容 ── */
  const tabs = [
    { id: 'drafts'    as TabId, label: '草稿箱',   icon: FileText, count: draftTotal },
    { id: 'published' as TabId, label: '已发布',   icon: BookOpen, count: pubTotal },
    { id: 'materials' as TabId, label: '公众号素材', icon: Image,  count: matTotal },
  ]

  const keyword = searchQuery.trim().toLowerCase()
  const visibleDrafts = keyword
    ? drafts.filter(item => `${item.title} ${item.digest}`.toLowerCase().includes(keyword))
    : drafts
  const visiblePubItems = keyword
    ? pubItems.filter(item => `${item.title} ${item.digest}`.toLowerCase().includes(keyword))
    : pubItems
  const visibleMatItems = keyword
    ? matItems.filter(item => `${item.name} ${item.media_id}`.toLowerCase().includes(keyword))
    : matItems

  return (
    <WorkspaceLayout activePath="/drafts" breadcrumb="微信草稿">
      <div className="wd-root">
        <div className="ws-page wd-page">
          <header className="ws-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">微信草稿</h1>
              <p className="ws-page-sub">确认同步结果后，再决定是否发表；已发布文章与永久素材也在这里管理。</p>
            </div>
            <div className="ws-page-actions">
              <Button variant="plain"
                className="wd-refresh-btn"
                title="刷新"
                aria-label="刷新"
                disabled={draftLoading || pubLoading || matLoading}
                onClick={() => {
                  if (tab === 'drafts')    { setDraftOffset(0); fetchDrafts(0) }
                  if (tab === 'published') { setPubLoaded(false); setPubOffset(0) }
                  if (tab === 'materials') { setMatLoaded(false); setMatOffset(0) }
                }}
              >
                <RefreshCw size={14} className={(draftLoading || pubLoading || matLoading) ? 'wd-spin' : ''} />
              </Button>
              <Button variant="plain" className="wd-refresh-btn wd-materials-btn" onClick={() => navigate('/wechat/materials')}>
                <Image size={14} /> 素材管理
              </Button>
              <Button variant="plain" className="wd-primary-action" onClick={() => navigate('/account')}>
                <Link2 size={14} /> 账号连接
              </Button>
            </div>
          </header>

          <section className="wd-board ws-surface-card">
            <div className="wd-board-head">
              <div className="wd-board-head-top">
                <h2 className="wd-board-title">微信草稿箱</h2>
                <span className="wd-board-pill">公众号已连接</span>
              </div>
              <div className="wd-tabs-bar">
                <div className="wd-tabs">
                  {tabs.map(t => (
                    <Button variant="plain"
                      key={t.id}
                      className={`wd-tab${tab === t.id ? ' wd-tab--active' : ''}`}
                      aria-pressed={tab === t.id}
                      onClick={() => setTab(t.id)}
                    >
                      <t.icon size={14} />
                      {t.label}
                      {t.count > 0 && (
                        <span className="wd-tab-count">{t.count}</span>
                      )}
                    </Button>
                  ))}
                </div>
                <label className="wd-search">
                  <Search size={14} />
                  <Input
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="搜索草稿或文章标题..."
                    aria-label="搜索草稿或文章标题"
                  />
                </label>
              </div>
            </div>

      {/* ════════════════════════════════════════
          草稿箱 Tab
      ════════════════════════════════════════ */}
      {tab === 'drafts' && (
        <>
          {draftError && (
            <div className="wd-error-bar">
              {draftError}
              <Button variant="plain" onClick={() => fetchDrafts(0)}>重试</Button>
            </div>
          )}
          {draftLoading && drafts.length === 0 && (
            <div className="wd-loading"><div className="wd-spinner" /><p>拉取草稿箱...</p></div>
          )}
          {!draftLoading && !draftError && drafts.length === 0 && (
            <div className="wd-empty">
              <div className="wd-empty-icon"><FileText size={36} /></div>
              <p className="wd-empty-title">草稿箱是空的</p>
              <p className="wd-empty-desc">在文章排版页点击「保存到微信草稿」，再刷新这里查看</p>
            </div>
          )}
          {visibleDrafts.length > 0 && (
            <main className="wd-main">
              <div className="wd-list">
                {visibleDrafts.map((item, index) => (
                  <div key={item.media_id} className="wd-card">
                    <div className="wd-card-thumb">
                      {item.thumb_url && !brokenThumbs[item.media_id]
                        ? <img src={wxImg(item.thumb_url)!} alt={`《${item.title || '未命名文章'}》草稿封面`} onError={() => setBrokenThumbs(prev => ({ ...prev, [item.media_id]: true }))} />
                        : <div className="wd-card-thumb-placeholder"><FileText size={18} /></div>
                      }
                    </div>
                    <div className="wd-card-body">
                      <div className="wd-card-title">{item.title}</div>
                      {item.digest && <div className="wd-card-digest">{item.digest}</div>}
                      <div className="wd-card-meta">
                        <span className="wd-status-pill">已写入微信</span>
                        <span className="wd-card-time"><Clock size={11} />{formatTime(item.update_time)}</span>
                        {item.count > 1 && (
                          <span className="wd-card-multi"><Layers size={11} />{item.count} 篇图文</span>
                        )}
                      </div>
                    </div>
                    <div className="wd-card-actions">
                      {/* 导入编辑 */}
                      <Button variant="plain"
                        className="wd-btn wd-btn--import"
                        disabled={!!importing || !!deleting || !!publishing}
                        onClick={() => handleImport(item)}
                        title="导入到编辑器"
                      >
                        {importing === item.media_id
                          ? <Loader2 size={12} className="wd-spin" />
                          : <Download size={12} />
                        }
                        导入编辑
                      </Button>
                      {/* 发布 */}
                      <Button variant="plain"
                        className="wd-btn wd-btn--publish"
                        disabled={!!importing || !!deleting || !!publishing}
                        onClick={() => openPublishDialog(item, index)}
                        title="配置并发布到公众号"
                      >
                        {publishing === item.media_id
                          ? <Loader2 size={12} className="wd-spin" />
                          : <Send size={12} />
                        }
                        发布
                      </Button>
                      {/* 预览 */}
                      {item.url && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="wd-btn wd-btn--preview"
                          title="在微信中预览"
                        >
                          <ExternalLink size={12} />
                          预览
                        </a>
                      )}
                      {/* 删除 */}
                      <Button variant="plain"
                        className="wd-btn wd-btn--delete"
                        disabled={!!importing || !!deleting || !!publishing}
                        onClick={() => handleDeleteDraft(item)}
                        title="删除草稿"
                      >
                        {deleting === item.media_id
                          ? <Loader2 size={12} className="wd-spin" />
                          : <Trash2 size={12} />
                        }
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              {drafts.length < draftTotal && (
                <div className="wd-load-more">
                  <Button variant="plain"
                    className="wd-load-more-btn"
                    onClick={() => fetchDrafts(draftOffset)}
                    disabled={draftLoading}
                  >
                    {draftLoading
                      ? <><div className="wd-spinner wd-spinner--sm" />加载中...</>
                      : `加载更多（还有 ${draftTotal - drafts.length} 篇）`
                    }
                  </Button>
                </div>
              )}
            </main>
          )}
        </>
      )}

      {/* ════════════════════════════════════════
          已发布 Tab
      ════════════════════════════════════════ */}
      {tab === 'published' && (
        <>
          {/* 48001 权限不足 — 优雅降级提示 */}
          {pubNoAuth && (
            <div className="wd-empty">
              <div className="wd-empty-icon"><BookOpen size={36} /></div>
              <p className="wd-empty-title">当前账号没有「已发布」查询权限</p>
              <p className="wd-empty-desc">
                微信 <code>freepublish/batchget</code> 接口仅对<strong>已认证服务号</strong>开放，
                订阅号或未认证服务号无法使用此功能。
                草稿箱及素材库不受影响，可正常使用。
              </p>
            </div>
          )}
          {pubError && !pubNoAuth && (
            <div className="wd-error-bar">
              {pubError}
              <Button variant="plain" onClick={() => { setPubLoaded(false); fetchPublished(0) }}>重试</Button>
            </div>
          )}
          {pubLoading && pubItems.length === 0 && (
            <div className="wd-loading"><div className="wd-spinner" /><p>拉取已发布文章...</p></div>
          )}
          {!pubLoading && !pubError && !pubNoAuth && pubItems.length === 0 && pubLoaded && (
            <div className="wd-empty">
              <div className="wd-empty-icon"><BookOpen size={36} /></div>
              <p className="wd-empty-title">还没有已发布的文章</p>
              <p className="wd-empty-desc">从草稿箱点击「发布」，文章将出现在这里</p>
            </div>
          )}
          {visiblePubItems.length > 0 && (
            <main className="wd-main">
              {/* 阅读统计摘要 */}
              {!statsLoading && Object.keys(statsMap).length > 0 && (
                <div className="wd-stats-banner">
                  <BarChart2 size={14} />
                  <span>近 7 天数据：</span>
                  {Object.values(statsMap).slice(0, 3).map(s => (
                    <span key={s.title} className="wd-stats-item">
                      「{s.title.substring(0, 10)}...」
                      <strong>{s.read_num.toLocaleString()}</strong> 阅读
                    </span>
                  ))}
                </div>
              )}
              <div className="wd-list">
                {visiblePubItems.map(item => {
                  const stat = statsMap[item.title]
                  return (
                    <div key={item.article_id} className="wd-card">
                      <div className="wd-card-thumb">
                        {item.thumb_url && !brokenThumbs[item.article_id]
                          ? <img src={wxImg(item.thumb_url)!} alt={`《${item.title || '未命名文章'}》已发布封面`} onError={() => setBrokenThumbs(prev => ({ ...prev, [item.article_id]: true }))} />
                          : <div className="wd-card-thumb-placeholder"><BookOpen size={18} /></div>
                        }
                      </div>
                      <div className="wd-card-body">
                        <div className="wd-card-title">{item.title}</div>
                        {item.digest && <div className="wd-card-digest">{item.digest}</div>}
                        <div className="wd-card-meta">
                          <span className="wd-card-time"><Clock size={11} />{formatTime(item.update_time)}</span>
                          {item.count > 1 && (
                            <span className="wd-card-multi"><Layers size={11} />{item.count} 篇图文</span>
                          )}
                          {/* 阅读数徽章 */}
                          {stat && (
                            <span className="wd-card-reads">
                              <BarChart2 size={11} />
                              {stat.read_num.toLocaleString()} 阅读 · {stat.share_num} 分享
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="wd-card-actions">
                        {item.url && (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="wd-btn wd-btn--preview"
                          >
                            <ExternalLink size={12} />
                            查看原文
                          </a>
                        )}
                        <a
                          href={item.url ?? '#'}
                          target="_blank"
                          rel="noreferrer"
                          className="wd-btn wd-btn--import"
                          onClick={e => { if (!item.url) e.preventDefault() }}
                        >
                          <ChevronRight size={12} />
                          详情
                        </a>
                      </div>
                    </div>
                  )
                })}
              </div>
              {pubItems.length < pubTotal && (
                <div className="wd-load-more">
                  <Button variant="plain"
                    className="wd-load-more-btn"
                    onClick={() => fetchPublished(pubOffset)}
                    disabled={pubLoading}
                  >
                    {pubLoading
                      ? <><div className="wd-spinner wd-spinner--sm" />加载中...</>
                      : `加载更多（还有 ${pubTotal - pubItems.length} 篇）`
                    }
                  </Button>
                </div>
              )}
            </main>
          )}
        </>
      )}

      {/* ════════════════════════════════════════
          素材库 Tab
      ════════════════════════════════════════ */}
      {tab === 'materials' && (
        <>
          {/* 素材类型切换 */}
          <div className="wd-mat-toolbar">
            {(['image','voice','video'] as const).map(t => (
              <Button variant="plain"
                key={t}
                className={`wd-mat-type-btn${matType === t ? ' wd-mat-type-btn--active' : ''}`}
                onClick={() => setMatType(t)}
              >
                {{ image: '图片', voice: '音频', video: '视频' }[t]}
              </Button>
            ))}
            {matTotal > 0 && (
              <span className="wd-mat-total">共 {matTotal} 个素材</span>
            )}
          </div>

          {matError && (
            <div className="wd-error-bar">
              {matError}
              <Button variant="plain" onClick={() => { setMatLoaded(false) }}>重试</Button>
            </div>
          )}
          {matLoading && matItems.length === 0 && (
            <div className="wd-loading"><div className="wd-spinner" /><p>拉取素材库...</p></div>
          )}
          {!matLoading && !matError && matItems.length === 0 && matLoaded && (
            <div className="wd-empty">
              <div className="wd-empty-icon"><Image size={36} /></div>
              <p className="wd-empty-title">没有{({ image:'图片', voice:'音频', video:'视频' })[matType]}素材</p>
              <p className="wd-empty-desc">在公众号后台上传后会出现在这里</p>
            </div>
          )}

          {visibleMatItems.length > 0 && (
            <main className="wd-main">
              <div className={matType === 'image' ? 'wd-mat-grid' : 'wd-list'}>
                {visibleMatItems.map(item => (
                  matType === 'image' ? (
                    /* 图片网格 */
                    <div key={item.media_id} className="wd-mat-img-card">
                      <div className="wd-mat-img-wrap">
                        {!brokenThumbs[item.media_id] ? (
                          <img
                            src={wxImg(item.url)!}
                            alt={`${item.name || '未命名'}图片素材预览`}
                            loading="lazy"
                            onError={() => setBrokenThumbs(prev => ({ ...prev, [item.media_id]: true }))}
                          />
                        ) : (
                          <div className="wd-card-thumb-placeholder"><Image size={22} /></div>
                        )}
                        <div className="wd-mat-img-overlay">
                          <Button variant="plain"
                            className="wd-mat-del-btn"
                            onClick={() => handleDeleteMaterial(item)}
                            disabled={matDeleting === item.media_id}
                            title="删除素材"
                          >
                            {matDeleting === item.media_id
                              ? <Loader2 size={13} className="wd-spin" />
                              : <Trash2 size={13} />
                            }
                          </Button>
                          <a href={item.url} target="_blank" rel="noreferrer" className="wd-mat-open-btn">
                            <ExternalLink size={13} />
                          </a>
                        </div>
                      </div>
                      <div className="wd-mat-img-name" title={item.name}>{item.name}</div>
                      <div className="wd-mat-img-time">{formatTime(item.update_time)}</div>
                    </div>
                  ) : (
                    /* 音频/视频列表 */
                    <div key={item.media_id} className="wd-card">
                      <div className="wd-card-thumb">
                        <div className="wd-card-thumb-placeholder">
                          {matType === 'voice' ? '🎵' : '🎬'}
                        </div>
                      </div>
                      <div className="wd-card-body">
                        <div className="wd-card-title">{item.name}</div>
                        <div className="wd-card-meta">
                          <span className="wd-card-time"><Clock size={11} />{formatTime(item.update_time)}</span>
                        </div>
                      </div>
                      <div className="wd-card-actions">
                        <Button variant="plain"
                          className="wd-btn wd-btn--delete"
                          onClick={() => handleDeleteMaterial(item)}
                          disabled={matDeleting === item.media_id}
                          title="删除"
                        >
                          {matDeleting === item.media_id
                            ? <Loader2 size={12} className="wd-spin" />
                            : <Trash2 size={12} />
                          }
                        </Button>
                      </div>
                    </div>
                  )
                ))}
              </div>

              {matItems.length < matTotal && (
                <div className="wd-load-more">
                  <Button variant="plain"
                    className="wd-load-more-btn"
                    onClick={() => fetchMaterials(matOffset, matType)}
                    disabled={matLoading}
                  >
                    {matLoading
                      ? <><div className="wd-spinner wd-spinner--sm" />加载中...</>
                      : `加载更多（还有 ${matTotal - matItems.length} 个）`
                    }
                  </Button>
                </div>
              )}
            </main>
          )}
        </>
      )}
          </section>
        </div>

      {publishTarget && publishOptions && (
        <div
          className="wd-publish-backdrop"
          onMouseDown={event => {
            if (event.currentTarget === event.target && !publishing) setPublishTarget(null)
          }}
        >
          <section className="wd-publish-dialog" role="dialog" aria-modal="true" aria-labelledby="wd-publish-title">
            <header className="wd-publish-head">
              <div>
                <p>微信后台发布</p>
                <h2 id="wd-publish-title">{publishTarget.item.title}</h2>
              </div>
              <Button variant="plain"
                className="wd-publish-close"
                onClick={() => setPublishTarget(null)}
                disabled={Boolean(publishing)}
                title="关闭"
                aria-label="关闭发布设置"
              >
                <X size={18} />
              </Button>
            </header>

            <div className="wd-publish-summary">
              <ShieldCheck size={17} />
              <span>系统会核对草稿标题，保存发布前后截图，并在微信返回明确状态后报告成功。</span>
            </div>

            <div className="wd-publish-settings">
              <label className="wd-publish-setting">
                <span>
                  <strong>声明原创</strong>
                  <small>仅在确认文章文字为原创时开启</small>
                </span>
                <Input
                  type="checkbox"
                  checked={publishOptions.declareOriginal}
                  onChange={event => updatePublishOption('declareOriginal', event.target.checked)}
                />
              </label>

              <div className="wd-publish-setting wd-publish-setting--stacked">
                <span>
                  <strong>留言范围</strong>
                  <small>保持草稿设置，或在发表前覆盖</small>
                </span>
                <div className="wd-segmented" role="group" aria-label="留言范围">
                  {([
                    ['keep', '保持现状'],
                    ['all', '所有人'],
                    ['fans', '仅关注者'],
                    ['off', '关闭'],
                  ] as Array<[WechatCommentMode, string]>).map(([value, label]) => (
                    <Button variant="plain"
                      key={value}
                      type="button"
                      aria-pressed={publishOptions.commentMode === value}
                      onClick={() => selectCommentMode(value)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>

              <label className="wd-publish-setting wd-publish-setting--ads">
                <span>
                  <strong>流量主广告</strong>
                  <small>进入广告设置并选择“打开全部广告”</small>
                </span>
                <Input
                  type="checkbox"
                  checked={publishOptions.enableAllAds}
                  onChange={event => updatePublishOption('enableAllAds', event.target.checked)}
                />
              </label>

              <div className="wd-publish-setting wd-publish-setting--locked">
                <span>
                  <strong>群发通知</strong>
                  <small>固定关闭，只发表到公众号主页，不占用群发次数</small>
                </span>
                <span>关闭</span>
              </div>
            </div>

            <footer className="wd-publish-actions">
              <Button variant="plain" type="button" onClick={() => setPublishTarget(null)} disabled={Boolean(publishing)}>取消</Button>
              <Button variant="plain"
                type="button"
                className="wd-publish-confirm"
                onClick={() => void handlePublishDraft()}
                disabled={Boolean(publishing)}
              >
                {publishing ? <Loader2 size={15} className="wd-spin" /> : <Send size={15} />}
                {publishing ? '正在核对并发表' : '确认发表'}
              </Button>
            </footer>
          </section>
        </div>
      )}
    </div>
    </WorkspaceLayout>
  )
}
