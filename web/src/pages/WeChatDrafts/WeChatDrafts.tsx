import { Checkbox, Input, SelectField, Textarea } from "../../components/FormControls/FormControls"
import Button from "../../components/Button/Button"
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  RefreshCw, FileText, Layers,
  ExternalLink, Link2, Loader2, Trash2,
  Send, Image, BookOpen, BarChart2, X, ShieldCheck, Search, Sparkles, Check,
} from 'lucide-react'
import { toast } from '../../components/Toast/Toast'
import WorkspaceLayout from '../../layouts/WorkspaceLayout'
import {
  composeWechatNewspic,
  extractErrorMessage,
  fetchJson,
  fetchWechatPublishConfig,
  fetchWechatSessionStatus,
  publishWechatDraft,
  pushWechatNewspicDraft,
  saveArticle,
  saveWechatPublishConfig,
  syncWechatHistoryArticles,
} from '../../utils/apiHelpers'
import { aiRequestConfig, loadAIConfig } from '../../utils/aiConfig'
import {
  hasWechatAnalyticsCookies,
  loadWechatAnalyticsCookies,
  loadWechatPublishOptions,
  saveWechatPublishOptions,
} from '../../utils/accountBindings'
import { useAuth } from '../../store/useAuth'
import {
  DEFAULT_WECHAT_PUBLISH_CONFIG,
  type WechatBrowserPublishOptions,
  type WechatCommentMode,
  type WechatPublishConfig,
} from '../../../shared/wechatPublish'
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

type TabId = 'drafts' | 'published' | 'materials' | 'newspic' | 'config'
type SortMode = 'recent' | 'oldest' | 'title'

const PAGE_SIZE = 10

function formatTime(ts: number): string {
  if (!ts) return '—'
  const d = new Date(ts * 1000)
  const month = d.getMonth() + 1
  const day = d.getDate()
  const hours = String(d.getHours()).padStart(2, '0')
  const minutes = String(d.getMinutes()).padStart(2, '0')
  const nowYear = new Date().getFullYear()
  if (d.getFullYear() !== nowYear) {
    return `${d.getFullYear()}年${month}月${day}日`
  }
  return `${month}月${day}日 ${hours}:${minutes}`
}

/* ══════════════════════════════════════════════
   主组件
══════════════════════════════════════════════ */
export default function WeChatDrafts() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [tab, setTab] = useState<TabId>('drafts')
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
  const [pubNoAuth,     setPubNoAuth]     = useState(false)
  const [pubLoaded,     setPubLoaded]     = useState(false)
  const [statsMap,      setStatsMap]      = useState<Record<string, ArticleStat>>({})
  const [statsLoading,  setStatsLoading]  = useState(false)

  /* ── 素材库 state ── */
  const [matItems,    setMatItems]    = useState<MaterialItem[]>([])
  const [matTotal,    setMatTotal]    = useState(0)
  const [matOffset,   setMatOffset]   = useState(0)
  const [matLoading,  setMatLoading]  = useState(false)
  const [matError,    setMatError]    = useState<string | null>(null)
  const [matLoaded,   setMatLoaded]   = useState(false)
  const [matDeleting, setMatDeleting] = useState<string | null>(null)
  const [matType,     setMatType]     = useState<'image' | 'voice' | 'video'>('image')
  const prevMatType = useRef(matType)

  /* ── 搜索、排序与缩略图兜底 ── */
  const [searchQuery, setSearchQuery] = useState('')
  const [sortBy, setSortBy] = useState<SortMode>('recent')
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({})

  const [serverSessionReady, setServerSessionReady] = useState(false)

  /* ── 发图文（小绿书）state ── */
  const [newspicTitle, setNewspicTitle] = useState('')
  const [newspicContent, setNewspicContent] = useState('')
  const [newspicImageIds, setNewspicImageIds] = useState<string[]>([])
  const [newspicOpenComment, setNewspicOpenComment] = useState(true)
  const [newspicFansOnly, setNewspicFansOnly] = useState(false)
  const [newspicComposing, setNewspicComposing] = useState(false)
  const [newspicPushing, setNewspicPushing] = useState(false)
  const [newspicRagCount, setNewspicRagCount] = useState<number | null>(null)

  /* ── 公众号发布配置 state ── */
  const [wxConfig, setWxConfig] = useState<WechatPublishConfig>(DEFAULT_WECHAT_PUBLISH_CONFIG)
  const [wxConfigSaving, setWxConfigSaving] = useState(false)
  const [syncingHistory, setSyncingHistory] = useState(false)

  const handleSyncHistoryToLocal = async () => {
    setSyncingHistory(true)
    try {
      const res = await syncWechatHistoryArticles(getWxHeaders(), {
        includePublished: true,
        includeDrafts: true,
        limit: 20,
      })
      toast.success(
        `已拉取已发布 ${res.fetchedPublished} 篇、草稿 ${res.fetchedDrafts} 篇：新入库 ${res.imported} 篇（跳过重复 ${res.skipped} 篇），可在「账号与资产」一键学习写作风格`,
      )
    } catch (err) {
      toast.error(extractErrorMessage(err, '同步公众号历史文章失败'))
    } finally {
      setSyncingHistory(false)
    }
  }

  /* ── 绑定状态检查 ── */
  useEffect(() => {
    setBound(hasWxCreds())
    fetchWechatSessionStatus()
      .then(s => setServerSessionReady(Boolean(s.connected)))
      .catch(() => {})
    fetchWechatPublishConfig()
      .then(cfg => {
        setWxConfig(cfg)
        setNewspicOpenComment(cfg.needOpenComment)
        setNewspicFansOnly(cfg.onlyFansCanComment)
      })
      .catch(() => {})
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
      const articleId = `${dateStr}-${slug || Date.now()}`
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
      setDraftTotal(t => Math.max(0, t - 1))
      toast.success(`草稿「${item.title}」已删除`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败')
    } finally { setDeleting(null) }
  }

  /* 浏览器发布草稿 */
  const openPublishDialog = (item: DraftItem, index: number) => {
    if (!user || (!serverSessionReady && !hasWechatAnalyticsCookies(user.id))) {
      toast.warn('请先在账号页微信扫码连接微信后台，自动发布需要登录态', {
        action: { label: '去扫码连接', onClick: () => navigate('/account') },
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
    const localCookies = loadWechatAnalyticsCookies(user.id)
    if (!serverSessionReady && !localCookies) {
      toast.error('微信后台会话未连接，请前往账号页重新扫码')
      return
    }
    const { item, index } = publishTarget
    saveWechatPublishOptions(user.id, publishOptions)
    setPublishing(item.media_id)
    try {
      const result = await publishWechatDraft({
        mediaId: item.media_id,
        index,
        ...(serverSessionReady ? { useServerSession: true } : { cookies: localCookies }),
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
      setMatTotal(t => Math.max(0, t - 1))
      toast.success(`素材「${item.name}」已删除`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败')
    } finally { setMatDeleting(null) }
  }

  const handleRefreshCurrentTab = () => {
    if (tab === 'drafts') { setDraftOffset(0); fetchDrafts(0) }
    if (tab === 'published') { setPubLoaded(false); setPubOffset(0) }
    if (tab === 'materials') { setMatLoaded(false); setMatOffset(0) }
  }

  const keyword = searchQuery.trim().toLowerCase()

  const visibleDrafts = useMemo(() => {
    const list = keyword
      ? drafts.filter(item => `${item.title} ${item.digest}`.toLowerCase().includes(keyword))
      : drafts
    const sorted = [...list]
    if (sortBy === 'recent') sorted.sort((a, b) => (b.update_time || 0) - (a.update_time || 0))
    else if (sortBy === 'oldest') sorted.sort((a, b) => (a.update_time || 0) - (b.update_time || 0))
    else sorted.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'zh-CN'))
    return sorted
  }, [drafts, keyword, sortBy])

  const visiblePubItems = useMemo(() => {
    const list = keyword
      ? pubItems.filter(item => `${item.title} ${item.digest}`.toLowerCase().includes(keyword))
      : pubItems
    const sorted = [...list]
    if (sortBy === 'recent') sorted.sort((a, b) => (b.update_time || 0) - (a.update_time || 0))
    else if (sortBy === 'oldest') sorted.sort((a, b) => (a.update_time || 0) - (b.update_time || 0))
    else sorted.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'zh-CN'))
    return sorted
  }, [pubItems, keyword, sortBy])

  const visibleMatItems = useMemo(() => {
    const list = keyword
      ? matItems.filter(item => `${item.name} ${item.media_id}`.toLowerCase().includes(keyword))
      : matItems
    const sorted = [...list]
    if (sortBy === 'recent') sorted.sort((a, b) => (b.update_time || 0) - (a.update_time || 0))
    else if (sortBy === 'oldest') sorted.sort((a, b) => (a.update_time || 0) - (b.update_time || 0))
    else sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'zh-CN'))
    return sorted
  }, [matItems, keyword, sortBy])

  /* ── 未绑定 ── */
  if (bound === false) {
    return (
      <WorkspaceLayout activePath="/drafts" breadcrumb="微信草稿">
        <main className="ws-page wd-page">
          <header className="ws-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">微信草稿</h1>
            </div>
          </header>
          <div className="wd-empty ws-surface-card">
            <img className="wd-empty-art" src="/assets/ui/publish-still-life.webp" alt="" aria-hidden="true" />
            <h2 className="wd-empty-title">先连接微信公众号</h2>
            <p className="wd-empty-desc">绑定公众号 AppID 与 AppSecret 后，即可同步和核对微信草稿箱、已发布文章及永久素材。</p>
            <Button variant="brand" onClick={() => navigate('/account')}>前往连接公众号</Button>
          </div>
        </main>
      </WorkspaceLayout>
    )
  }

  const tabs = [
    { id: 'drafts'    as TabId, label: '草稿箱',     count: draftTotal },
    { id: 'published' as TabId, label: '已发布',     count: pubTotal },
    { id: 'materials' as TabId, label: '公众号素材', count: matTotal },
    { id: 'newspic'   as TabId, label: '发图文（小绿书）', count: newspicImageIds.length },
    { id: 'config'    as TabId, label: '公众号配置', count: 0 },
  ]

  const toggleNewspicImage = (mediaId: string) => {
    setNewspicImageIds(prev => {
      if (prev.includes(mediaId)) return prev.filter(id => id !== mediaId)
      if (prev.length >= 20) {
        toast.warn('单条图文最多选择 20 张图片')
        return prev
      }
      return [...prev, mediaId]
    })
  }

  const handleComposeNewspic = async () => {
    if (newspicComposing) return
    if (!newspicTitle.trim() && !newspicContent.trim()) {
      toast.warn('请先输入图文标题或要点素材')
      return
    }
    setNewspicComposing(true)
    try {
      const aiPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(aiRequestConfig(loadAIConfig())),
      )
      const res = await composeWechatNewspic({
        topic: newspicTitle.trim(),
        rawNotes: newspicContent.trim(),
        imageCount: Math.max(1, newspicImageIds.length),
        aiConfig: aiPayload,
      })
      setNewspicTitle(res.title)
      const tagSuffix = res.tags.length > 0 ? `\n\n${res.tags.map(t => (t.startsWith('#') ? t : `#${t}`)).join(' ')}` : ''
      setNewspicContent(res.content + (res.content.includes('#') ? '' : tagSuffix))
      setNewspicRagCount(res.ragUsedCount)
      toast.success(res.ragUsedCount > 0 ? `已结合 ${res.ragUsedCount} 篇 RAG 知识库素材润色图文` : '图文文案已润色完成')
    } catch (err) {
      toast.error(extractErrorMessage(err, '图文文案润色失败'))
    } finally {
      setNewspicComposing(false)
    }
  }

  const handlePushNewspic = async () => {
    if (newspicPushing) return
    if (!newspicTitle.trim()) {
      toast.warn('请填写图文标题')
      return
    }
    if (newspicImageIds.length === 0) {
      toast.warn('请先从下方公众号图片素材中勾选至少 1 张图片')
      return
    }
    setNewspicPushing(true)
    try {
      const res = await pushWechatNewspicDraft(
        {
          title: newspicTitle.trim(),
          content: newspicContent.trim(),
          imageMediaIds: newspicImageIds,
          needOpenComment: newspicOpenComment,
          onlyFansCanComment: newspicFansOnly,
        },
        getWxHeaders(),
      )
      toast.success(`已推送 ${res.imageCount} 图小绿书草稿到微信草稿箱`)
      setNewspicTitle('')
      setNewspicContent('')
      setNewspicImageIds([])
      setTab('drafts')
      void fetchDrafts(0)
    } catch (err) {
      toast.error(extractErrorMessage(err, '推送图文草稿失败'))
    } finally {
      setNewspicPushing(false)
    }
  }

  const handleSaveWxConfig = async () => {
    if (wxConfigSaving) return
    setWxConfigSaving(true)
    try {
      const saved = await saveWechatPublishConfig(wxConfig)
      setWxConfig(saved)
      if (user) {
        saveWechatPublishOptions(user.id, {
          declareOriginal: saved.declareOriginal,
          commentMode: saved.commentMode,
          enableAllAds: saved.enableAllAds,
          notifyFans: saved.notifyFans,
        })
      }
      toast.success('公众号默认发布与互动配置已保存')
    } catch (err) {
      toast.error(extractErrorMessage(err, '保存公众号配置失败'))
    } finally {
      setWxConfigSaving(false)
    }
  }

  const isAnyLoading = draftLoading || pubLoading || matLoading
  const activeTotal = tab === 'drafts' ? draftTotal : tab === 'published' ? pubTotal : matTotal

  return (
    <WorkspaceLayout activePath="/drafts" breadcrumb="微信草稿">
      <div className="wd-root">
        <div className="ws-page wd-page">
          <header className="ws-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">微信草稿</h1>
            </div>
            <div className="ws-page-actions">
              <Button
                variant="secondary"
                disabled={syncingHistory || isAnyLoading}
                onClick={() => void handleSyncHistoryToLocal()}
                title="一键拉取公众号已发布文章与草稿正文到本地文章库，供 AI 学习写作风格与知识库检索"
              >
                {syncingHistory ? <Loader2 size={14} className="wd-spin" /> : <Sparkles size={14} />}
                {syncingHistory ? '同步中…' : '一键同步入库学风格'}
              </Button>
              <Button
                variant="secondary"
                disabled={isAnyLoading}
                onClick={handleRefreshCurrentTab}
              >
                <RefreshCw size={14} className={isAnyLoading ? 'wd-spin' : ''} />
                刷新草稿
              </Button>
              <Button variant="brand" onClick={() => navigate('/account')}>
                <Link2 size={14} />
                账号连接
              </Button>
            </div>
          </header>

          <section className="wd-board ws-surface-card" aria-label="微信草稿箱">
            <div className="wd-board-head">
              <div className="wd-board-head-top">
                <h2 className="wd-board-title">微信草稿箱</h2>
                <span className="wd-board-pill">公众号已连接</span>
              </div>
              <div className="wd-tabs" role="tablist" aria-label="微信内容分类">
                {tabs.map(t => (
                  <Button
                    variant="plain"
                    key={t.id}
                    role="tab"
                    aria-selected={tab === t.id}
                    className={`wd-tab${tab === t.id ? ' wd-tab--active' : ''}`}
                    onClick={() => {
                      setTab(t.id)
                      if (t.id === 'newspic' && (!matLoaded || matType !== 'image')) {
                        setMatType('image')
                        void fetchMaterials(0, 'image')
                      }
                    }}
                  >
                    <span>{t.label}</span>
                    {t.count > 0 && (
                      <span className="wd-tab-count">{t.count}</span>
                    )}
                  </Button>
                ))}
              </div>
            </div>

            <div className="wd-toolbar">
              <label className="wd-search">
                <Search size={14} />
                <Input
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="搜索草稿或文章标题…"
                  aria-label="搜索草稿或文章标题"
                />
                {searchQuery ? (
                  <Button
                    variant="plain"
                    className="wd-search-clear"
                    title="清除搜索"
                    aria-label="清除搜索"
                    onClick={() => setSearchQuery('')}
                  >
                    <X size={13} />
                  </Button>
                ) : null}
              </label>

              <div className="wd-toolbar-right">
                <Button
                  variant="plain"
                  className="wd-icon-refresh-btn"
                  title="刷新"
                  aria-label="刷新"
                  disabled={isAnyLoading}
                  onClick={handleRefreshCurrentTab}
                >
                  <RefreshCw size={14} className={isAnyLoading ? 'wd-spin' : ''} />
                </Button>
                <SelectField
                  className="wd-sort-select"
                  aria-label="排序方式"
                  value={sortBy}
                  onChange={e => setSortBy(e.target.value as SortMode)}
                >
                  <option value="recent">更新时间</option>
                  <option value="oldest">最早更新</option>
                  <option value="title">按标题</option>
                </SelectField>
              </div>
            </div>

            {/* ════════════════════════════════════════
                草稿箱 Tab
            ════════════════════════════════════════ */}
            {tab === 'drafts' && (
              <>
                {draftError && (
                  <div className="wd-error-bar">
                    <span>{draftError}</span>
                    <Button variant="plain" onClick={() => fetchDrafts(0)}>重试</Button>
                  </div>
                )}
                {draftLoading && drafts.length === 0 && (
                  <div className="wd-loading"><div className="wd-spinner" /><p>拉取草稿箱...</p></div>
                )}
                {!draftLoading && !draftError && drafts.length === 0 && (
                  <div className="wd-empty">
                    <div className="wd-empty-icon"><FileText size={28} /></div>
                    <p className="wd-empty-title">草稿箱是空的</p>
                    <p className="wd-empty-desc">在文章排版页点击「保存到微信草稿」，再刷新这里查看。</p>
                  </div>
                )}
                {!draftLoading && !draftError && drafts.length > 0 && visibleDrafts.length === 0 && (
                  <div className="wd-empty">
                    <div className="wd-empty-icon"><Search size={24} /></div>
                    <p className="wd-empty-title">没有匹配的草稿</p>
                    <p className="wd-empty-desc">尝试换个关键词或清空搜索条件。</p>
                  </div>
                )}
                {visibleDrafts.length > 0 && (
                  <main className="wd-main">
                    <div className="wd-table-head" role="row">
                      <span role="columnheader">文章</span>
                      <span role="columnheader">状态</span>
                      <span role="columnheader">更新时间</span>
                      <span role="columnheader" className="wd-col-actions">操作</span>
                    </div>
                    <div className="wd-list">
                      {visibleDrafts.map((item, index) => {
                        const thumbSrc = wxImg(item.thumb_url)
                        const apiIndex = drafts.findIndex(d => d.media_id === item.media_id)
                        return (
                        <div key={item.media_id} className="wd-row">
                          <div className="wd-row-article">
                            <div className="wd-thumb">
                              {thumbSrc && !brokenThumbs[item.media_id]
                                ? (
                                  <img
                                    src={thumbSrc}
                                    alt={`《${item.title || '未命名文章'}》草稿封面`}
                                    onError={() => setBrokenThumbs(prev => ({ ...prev, [item.media_id]: true }))}
                                  />
                                )
                                : <div className="wd-thumb-placeholder"><FileText size={16} /></div>
                              }
                            </div>
                            <div className="wd-article-copy">
                              <div className="wd-article-title" title={item.title}>{item.title}</div>
                              <div className="wd-article-sub">
                                {item.digest ? (
                                  <span className="wd-article-digest">{item.digest}</span>
                                ) : (
                                  <span>微信公众号草稿</span>
                                )}
                                {item.count > 1 && (
                                  <span className="wd-article-multi"><Layers size={11} />{item.count} 篇图文</span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="wd-row-status">
                            <span className="wd-status-pill wd-status-pill--synced">已写入微信</span>
                          </div>

                          <div className="wd-row-time">{formatTime(item.update_time)}</div>

                          <div className="wd-row-actions">
                            <Button
                              variant="plain"
                              className="wd-action-btn wd-action-btn--publish"
                              disabled={!!importing || !!deleting || !!publishing}
                              onClick={() => openPublishDialog(item, apiIndex >= 0 ? apiIndex : index)}
                              title="配置并发布到公众号"
                            >
                              {publishing === item.media_id ? (
                                <Loader2 size={12} className="wd-spin" aria-hidden="true" />
                              ) : null}
                              发布
                            </Button>
                            <Button
                              variant="plain"
                              className="wd-action-link"
                              disabled={!!importing || !!deleting || !!publishing}
                              onClick={() => handleImport(item)}
                              title="导入到编辑器"
                            >
                              {importing === item.media_id ? '导入中...' : '导入编辑'}
                            </Button>
                            {item.url && (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noreferrer"
                                className="wd-action-icon"
                                title="在微信中预览"
                                aria-label={`在微信中预览：${item.title}`}
                              >
                                <ExternalLink size={14} />
                              </a>
                            )}
                            <Button
                              variant="plain"
                              className="wd-action-delete"
                              disabled={!!importing || !!deleting || !!publishing}
                              onClick={() => handleDeleteDraft(item)}
                              title="删除草稿"
                              aria-label={`删除草稿：${item.title}`}
                            >
                              {deleting === item.media_id
                                ? <Loader2 size={14} className="wd-spin" />
                                : <Trash2 size={14} />
                              }
                            </Button>
                          </div>
                        </div>
                        )
                      })}
                    </div>
                  </main>
                )}
              </>
            )}

            {/* ════════════════════════════════════════
                已发布 Tab
            ════════════════════════════════════════ */}
            {tab === 'published' && (
              <>
                {pubNoAuth && (
                  <div className="wd-empty">
                    <div className="wd-empty-icon"><BookOpen size={28} /></div>
                    <p className="wd-empty-title">当前账号没有「已发布」查询权限</p>
                    <p className="wd-empty-desc">
                      微信 <code>freepublish/batchget</code> 接口仅对<strong>已认证服务号</strong>开放，
                      订阅号或未认证服务号无法使用此功能。草稿箱及素材库不受影响。
                    </p>
                  </div>
                )}
                {pubError && !pubNoAuth && (
                  <div className="wd-error-bar">
                    <span>{pubError}</span>
                    <Button variant="plain" onClick={() => { setPubLoaded(false); fetchPublished(0) }}>重试</Button>
                  </div>
                )}
                {pubLoading && pubItems.length === 0 && (
                  <div className="wd-loading"><div className="wd-spinner" /><p>拉取已发布文章...</p></div>
                )}
                {!pubLoading && !pubError && !pubNoAuth && pubItems.length === 0 && pubLoaded && (
                  <div className="wd-empty">
                    <div className="wd-empty-icon"><BookOpen size={28} /></div>
                    <p className="wd-empty-title">还没有已发布的文章</p>
                    <p className="wd-empty-desc">从草稿箱点击「发布」，文章将出现在这里。</p>
                  </div>
                )}
                {visiblePubItems.length > 0 && (
                  <main className="wd-main">
                    {!statsLoading && Object.keys(statsMap).length > 0 && (
                      <div className="wd-stats-banner">
                        <BarChart2 size={14} />
                        <span>近 7 天数据：</span>
                        {Object.values(statsMap).slice(0, 3).map(s => (
                          <span key={s.title} className="wd-stats-item">
                            「{s.title.substring(0, 10)}…」
                            <strong>{s.read_num.toLocaleString()}</strong> 阅读
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="wd-table-head" role="row">
                      <span role="columnheader">文章</span>
                      <span role="columnheader">状态</span>
                      <span role="columnheader">更新时间</span>
                      <span role="columnheader" className="wd-col-actions">操作</span>
                    </div>
                    <div className="wd-list">
                      {visiblePubItems.map(item => {
                        const stat = statsMap[item.title]
                        const thumbSrc = wxImg(item.thumb_url)
                        return (
                          <div key={item.article_id} className="wd-row">
                            <div className="wd-row-article">
                              <div className="wd-thumb">
                                {thumbSrc && !brokenThumbs[item.article_id]
                                  ? (
                                    <img
                                      src={thumbSrc}
                                      alt={`《${item.title || '未命名文章'}》已发布封面`}
                                      onError={() => setBrokenThumbs(prev => ({ ...prev, [item.article_id]: true }))}
                                    />
                                  )
                                  : <div className="wd-thumb-placeholder"><BookOpen size={16} /></div>
                                }
                              </div>
                              <div className="wd-article-copy">
                                <div className="wd-article-title" title={item.title}>{item.title}</div>
                                <div className="wd-article-sub">
                                  {stat ? (
                                    <span className="wd-card-reads">
                                      <BarChart2 size={11} />
                                      {stat.read_num.toLocaleString()} 阅读 · {stat.share_num} 分享
                                    </span>
                                  ) : (
                                    <span className="wd-article-digest">{item.digest || '已发表到公众号主页'}</span>
                                  )}
                                  {item.count > 1 && (
                                    <span className="wd-article-multi"><Layers size={11} />{item.count} 篇图文</span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="wd-row-status">
                              <span className="wd-status-pill wd-status-pill--synced">已发布</span>
                            </div>

                            <div className="wd-row-time">{formatTime(item.update_time)}</div>

                            <div className="wd-row-actions">
                              {item.url ? (
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="wd-action-link"
                                >
                                  查看原文
                                </a>
                              ) : (
                                <span className="wd-row-time">—</span>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </main>
                )}
              </>
            )}

            {/* ════════════════════════════════════════
                素材库 Tab
            ════════════════════════════════════════ */}
            {tab === 'materials' && (
              <>
                <div className="wd-mat-toolbar">
                  <div className="wd-mat-pills" role="group" aria-label="素材子类型">
                    {(['image', 'voice', 'video'] as const).map(t => (
                      <Button
                        variant="plain"
                        key={t}
                        className={`wd-mat-type-btn${matType === t ? ' wd-mat-type-btn--active' : ''}`}
                        onClick={() => setMatType(t)}
                      >
                        {{ image: '图片', voice: '音频', video: '视频' }[t]}
                      </Button>
                    ))}
                  </div>
                  <Button variant="plain" className="wd-action-link" onClick={() => navigate('/wechat/materials')}>
                    上传与管理素材 →
                  </Button>
                </div>

                {matError && (
                  <div className="wd-error-bar">
                    <span>{matError}</span>
                    <Button variant="plain" onClick={() => { setMatLoaded(false) }}>重试</Button>
                  </div>
                )}
                {matLoading && matItems.length === 0 && (
                  <div className="wd-loading"><div className="wd-spinner" /><p>拉取素材库...</p></div>
                )}
                {!matLoading && !matError && matItems.length === 0 && matLoaded && (
                  <div className="wd-empty">
                    <div className="wd-empty-icon"><Image size={28} /></div>
                    <p className="wd-empty-title">没有{({ image: '图片', voice: '音频', video: '视频' })[matType]}素材</p>
                    <p className="wd-empty-desc">可以在「公众号素材」页面上传后回到这里查看。</p>
                  </div>
                )}

                {visibleMatItems.length > 0 && (
                  <main className="wd-main">
                    {matType === 'image' ? (
                      <div className="wd-mat-grid">
                        {visibleMatItems.map(item => {
                          const imgSrc = wxImg(item.url)
                          return (
                          <article key={item.media_id} className="wd-mat-img-card">
                            <div className="wd-mat-img-wrap">
                              {imgSrc && !brokenThumbs[item.media_id] ? (
                                <img
                                  src={imgSrc}
                                  alt={`${item.name || '未命名'}图片素材预览`}
                                  loading="lazy"
                                  onError={() => setBrokenThumbs(prev => ({ ...prev, [item.media_id]: true }))}
                                />
                              ) : (
                                <div className="wd-thumb-placeholder"><Image size={22} /></div>
                              )}
                            </div>
                            <div className="wd-mat-img-body">
                              <div className="wd-mat-img-name" title={item.name}>{item.name || '未命名图片'}</div>
                              <div className="wd-mat-img-foot">
                                <span className="wd-mat-img-time">{formatTime(item.update_time)}</span>
                                <div className="wd-mat-img-actions">
                                  <a
                                    href={item.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="wd-action-icon"
                                    title="查看原图"
                                    aria-label={`查看原图：${item.name}`}
                                  >
                                    <ExternalLink size={13} />
                                  </a>
                                  <Button
                                    variant="plain"
                                    className="wd-action-delete"
                                    onClick={() => handleDeleteMaterial(item)}
                                    disabled={matDeleting === item.media_id}
                                    title="删除素材"
                                    aria-label={`删除素材：${item.name}`}
                                  >
                                    {matDeleting === item.media_id
                                      ? <Loader2 size={13} className="wd-spin" />
                                      : <Trash2 size={13} />
                                    }
                                  </Button>
                                </div>
                              </div>
                            </div>
                          </article>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="wd-list">
                        {visibleMatItems.map(item => (
                          <div key={item.media_id} className="wd-row wd-row--simple">
                            <div className="wd-row-article">
                              <div className="wd-thumb">
                                <div className="wd-thumb-placeholder">
                                  {matType === 'voice' ? '音频' : '视频'}
                                </div>
                              </div>
                              <div className="wd-article-copy">
                                <div className="wd-article-title">{item.name}</div>
                                <div className="wd-article-sub">{formatTime(item.update_time)}</div>
                              </div>
                            </div>
                            <div className="wd-row-actions">
                              <Button
                                variant="plain"
                                className="wd-action-delete"
                                onClick={() => handleDeleteMaterial(item)}
                                disabled={matDeleting === item.media_id}
                                title="删除"
                                aria-label={`删除：${item.name}`}
                              >
                                {matDeleting === item.media_id
                                  ? <Loader2 size={14} className="wd-spin" />
                                  : <Trash2 size={14} />
                                }
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </main>
                )}
              </>
            )}

            {/* ════════════════════════════════════════
                发图文（小绿书 / newspic）Tab
            ════════════════════════════════════════ */}
            {tab === 'newspic' && (
              <div className="wd-newspic-wrap">
                <div className="wd-newspic-form">
                  <div className="wd-newspic-head">
                    <div>
                      <h3>发图文（微信公众号小绿书）</h3>
                      <p>支持最多 20 张图片滑动展示，结合 RAG 知识库一键润色短图文并直接推送到微信草稿箱。</p>
                    </div>
                    <Button
                      variant="secondary"
                      disabled={newspicComposing}
                      onClick={() => void handleComposeNewspic()}
                    >
                      {newspicComposing ? <Loader2 size={14} className="wd-spin" /> : <Sparkles size={14} />}
                      {newspicComposing ? 'RAG 润色中…' : 'RAG + AI 润色图文'}
                    </Button>
                  </div>

                  {newspicRagCount !== null && newspicRagCount > 0 && (
                    <div className="wd-newspic-rag-note">
                      已自动检索并参考知识库中 {newspicRagCount} 篇历史文章语调与素材。
                    </div>
                  )}

                  <label className="wd-config-field">
                    <span>图文标题（最多 64 字）</span>
                    <Input
                      value={newspicTitle}
                      maxLength={64}
                      onChange={e => setNewspicTitle(e.target.value)}
                      placeholder="例如：周末探访广州老街区，这 6 个角落最出片"
                    />
                  </label>

                  <label className="wd-config-field">
                    <span>图文正文 / 配文</span>
                    <Textarea
                      rows={5}
                      maxLength={2000}
                      value={newspicContent}
                      onChange={e => setNewspicContent(e.target.value)}
                      placeholder="输入图文配文或要点，点击右上角「RAG + AI 润色图文」自动成稿…"
                    />
                  </label>

                  <div className="wd-newspic-checks">
                    <Checkbox checked={newspicOpenComment} onCheckedChange={setNewspicOpenComment}>
                      开启读者留言
                    </Checkbox>
                    <Checkbox
                      checked={newspicFansOnly}
                      disabled={!newspicOpenComment}
                      onCheckedChange={setNewspicFansOnly}
                    >
                      仅关注后可留言
                    </Checkbox>
                  </div>

                  <div className="wd-newspic-picker">
                    <div className="wd-newspic-picker-head">
                      <strong>选择公众号图片素材（已选 {newspicImageIds.length}/20）</strong>
                      <div className="wd-newspic-picker-actions">
                        <Button variant="secondary" onClick={() => navigate('/wechat/materials')}>
                          上传新图片素材
                        </Button>
                        <Button
                          variant="secondary"
                          disabled={matLoading}
                          onClick={() => void fetchMaterials(0, 'image')}
                        >
                          刷新图片库
                        </Button>
                      </div>
                    </div>
                    {matLoading && matItems.length === 0 ? (
                      <div className="wd-loading"><div className="wd-spinner" /><p>加载公众号图片素材…</p></div>
                    ) : matItems.length === 0 ? (
                      <p className="wd-config-hint">暂未获取到图片素材，可先前往「素材管理」上传图片后刷新。</p>
                    ) : (
                      <div className="wd-newspic-grid">
                        {matItems.map(item => {
                          const idx = newspicImageIds.indexOf(item.media_id)
                          const selected = idx >= 0
                          const src = wxImg(item.url)
                          return (
                            <Button
                              variant="plain"
                              key={item.media_id}
                              type="button"
                              className={`wd-newspic-img-card${selected ? ' is-selected' : ''}`}
                              onClick={() => toggleNewspicImage(item.media_id)}
                            >
                              {src ? <img src={src} alt={item.name} /> : <Image size={20} />}
                              <span className="wd-newspic-img-badge">
                                {selected ? <><Check size={11} /> {idx + 1}</> : '选择'}
                              </span>
                            </Button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  <div className="wd-newspic-submit">
                    <Button
                      variant="brand"
                      disabled={newspicPushing || !newspicTitle.trim() || newspicImageIds.length === 0}
                      onClick={() => void handlePushNewspic()}
                    >
                      {newspicPushing ? <Loader2 size={14} className="wd-spin" /> : <Send size={14} />}
                      {newspicPushing ? '推送中…' : '推送小绿书草稿到微信'}
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* ════════════════════════════════════════
                公众号默认发布与互动配置 Tab
            ════════════════════════════════════════ */}
            {tab === 'config' && (
              <div className="wd-config-wrap">
                <div className="wd-config-head">
                  <h3>微信公众号默认发布配置</h3>
                  <p>保存后将自动作为草稿推送、发图文（小绿书）及后台发表的默认参数。</p>
                </div>

                <div className="wd-config-grid">
                  <label className="wd-config-field">
                    <span>默认作者名</span>
                    <Input
                      value={wxConfig.defaultAuthor}
                      maxLength={64}
                      onChange={e => setWxConfig(prev => ({ ...prev, defaultAuthor: e.target.value }))}
                      placeholder="例如：老东 / 编辑部"
                    />
                  </label>

                  <label className="wd-config-field">
                    <span>默认原文链接（选填）</span>
                    <Input
                      value={wxConfig.defaultContentSourceUrl}
                      maxLength={500}
                      onChange={e => setWxConfig(prev => ({ ...prev, defaultContentSourceUrl: e.target.value }))}
                      placeholder="https://..."
                    />
                  </label>

                  <label className="wd-config-field">
                    <span>默认摘要前缀（选填）</span>
                    <Input
                      value={wxConfig.defaultDigestPrefix}
                      maxLength={60}
                      onChange={e => setWxConfig(prev => ({ ...prev, defaultDigestPrefix: e.target.value }))}
                      placeholder="例如：【深度观察】"
                    />
                  </label>

                  <label className="wd-config-field">
                    <span>小绿书默认话题标签（选填）</span>
                    <Input
                      value={wxConfig.newspicDefaultTags}
                      maxLength={120}
                      onChange={e => setWxConfig(prev => ({ ...prev, newspicDefaultTags: e.target.value }))}
                      placeholder="例如：#城市漫步 #广州大学"
                    />
                  </label>

                  <label className="wd-config-field">
                    <span>发表时默认留言范围</span>
                    <SelectField
                      value={wxConfig.commentMode}
                      onChange={e => setWxConfig(prev => ({ ...prev, commentMode: e.target.value as WechatCommentMode }))}
                    >
                      <option value="keep">保持草稿现状</option>
                      <option value="all">所有人可留言</option>
                      <option value="fans">仅关注者可留言</option>
                      <option value="off">关闭留言</option>
                    </SelectField>
                  </label>
                </div>

                <div className="wd-config-toggles">
                  <Checkbox
                    checked={wxConfig.declareOriginal}
                    onCheckedChange={checked => setWxConfig(prev => ({ ...prev, declareOriginal: checked }))}
                  >
                    发表时默认开启「声明原创」
                  </Checkbox>
                  <Checkbox
                    checked={wxConfig.enableAllAds}
                    onCheckedChange={checked => setWxConfig(prev => ({ ...prev, enableAllAds: checked }))}
                  >
                    发表时默认开启「流量主全部广告」
                  </Checkbox>
                  <Checkbox
                    checked={wxConfig.needOpenComment}
                    onCheckedChange={checked => setWxConfig(prev => ({ ...prev, needOpenComment: checked }))}
                  >
                    新建草稿 / 小绿书默认开启留言
                  </Checkbox>
                  <Checkbox
                    checked={wxConfig.onlyFansCanComment}
                    disabled={!wxConfig.needOpenComment}
                    onCheckedChange={checked => setWxConfig(prev => ({ ...prev, onlyFansCanComment: checked }))}
                  >
                    新建草稿 / 小绿书默认仅粉丝可留言
                  </Checkbox>
                </div>

                <div className="wd-config-actions">
                  <Button variant="brand" disabled={wxConfigSaving} onClick={() => void handleSaveWxConfig()}>
                    {wxConfigSaving ? '保存中…' : '保存公众号配置'}
                  </Button>
                </div>
              </div>
            )}

            <footer className="wd-board-footer">
              <span>共 {activeTotal} {tab === 'materials' ? '个' : '篇'}</span>
              <div className="wd-footer-right">
                {tab === 'drafts' && drafts.length < draftTotal && (
                  <Button
                    variant="secondary"
                    onClick={() => fetchDrafts(draftOffset)}
                    disabled={draftLoading}
                  >
                    {draftLoading ? '加载中...' : `加载更多（还有 ${draftTotal - drafts.length} 篇）`}
                  </Button>
                )}
                {tab === 'published' && pubItems.length < pubTotal && (
                  <Button
                    variant="secondary"
                    onClick={() => fetchPublished(pubOffset)}
                    disabled={pubLoading}
                  >
                    {pubLoading ? '加载中...' : `加载更多（还有 ${pubTotal - pubItems.length} 篇）`}
                  </Button>
                )}
                {tab === 'materials' && matItems.length < matTotal && (
                  <Button
                    variant="secondary"
                    onClick={() => fetchMaterials(matOffset, matType)}
                    disabled={matLoading}
                  >
                    {matLoading ? '加载中...' : `加载更多（还有 ${matTotal - matItems.length} 个）`}
                  </Button>
                )}
                <Button variant="plain" className="wd-action-link" onClick={() => navigate('/wechat/materials')}>
                  素材管理
                </Button>
              </div>
            </footer>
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
                <Button
                  variant="plain"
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
                      <Button
                        variant="plain"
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

                <label className="wd-publish-setting">
                  <span>
                    <strong>群发通知（通知全部粉丝）</strong>
                    <small>
                      {publishOptions.notifyFans
                        ? '已开启：将向全部粉丝推送消息，并消耗 1 次群发额度'
                        : '未开启：仅发表到公众号主页，不向粉丝推送通知，不占用群发次数'}
                    </small>
                  </span>
                  <Input
                    type="checkbox"
                    checked={publishOptions.notifyFans}
                    onChange={event => updatePublishOption('notifyFans', event.target.checked)}
                  />
                </label>
              </div>

              <footer className="wd-publish-actions">
                <Button variant="secondary" type="button" onClick={() => setPublishTarget(null)} disabled={Boolean(publishing)}>取消</Button>
                <Button
                  variant="brand"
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
