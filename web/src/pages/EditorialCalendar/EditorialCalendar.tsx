import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent } from "react"
import { useNavigate } from "react-router-dom"
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  GripVertical,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react"
import {
  buildMonthGrid,
  buildWeekGrid,
  formatIsoDate,
  SCHEDULE_PLATFORM_LABELS,
  SCHEDULE_STATUS_META,
  type CalendarDayCell,
  type EditorialCalendarArticle,
  type EditorialScheduleItem,
  type EditorialSchedulePlatform,
  type EditorialScheduleStatus,
} from "../../../shared/editorialStudio"
import { slugifyArticleTitle } from "../../../shared/articleUrl"
import Button from "../../components/Button/Button"
import { Input, SelectField, Textarea } from "../../components/FormControls/FormControls"
import { toast } from "../../components/Toast/Toast"
import WorkspaceLayout from "../../layouts/WorkspaceLayout"
import { getWechatHeaders, loadWechatCredentials } from "../../utils/accountBindings"
import {
  deleteEditorialSchedule,
  extractErrorMessage,
  fetchEditorialCalendar,
  saveArticle,
  syncEditorialPublished,
  upsertEditorialSchedule,
} from "../../utils/apiHelpers"
import { articleEditorUrl } from "../../utils/articleNavigation"
import "./EditorialCalendar.css"

type CalendarViewMode = "month" | "week"
type PlatformFilter = "all" | EditorialSchedulePlatform
type StatusFilter = "all" | EditorialScheduleStatus
type BacklogFilter = "all" | "with-body" | "outline-only"

type ScheduleModalState =
  | { kind: "edit"; articleId: string }
  | { kind: "create"; initialDate: string; tab: "new" | "existing" }
  | null

const AUTO_SYNC_TTL_MS = 10 * 60 * 1000

const WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const

const ALL_STATUSES: readonly EditorialScheduleStatus[] = [
  "idea",
  "drafting",
  "ready",
  "published",
]

const ALL_PLATFORMS: readonly EditorialSchedulePlatform[] = [
  "wechat",
  "toutiao",
  "xiaohongshu",
]

const PLATFORM_SHORT_LABELS: Record<EditorialSchedulePlatform, string> = {
  wechat: "公",
  toutiao: "头",
  xiaohongshu: "红",
}

const PLATFORM_FILTER_OPTIONS: ReadonlyArray<{ id: PlatformFilter; label: string }> = [
  { id: "all", label: "全部平台" },
  { id: "wechat", label: "公众号" },
  { id: "toutiao", label: "今日头条" },
  { id: "xiaohongshu", label: "小红书" },
]

const STATUS_SORT_ORDER: Record<EditorialScheduleStatus, number> = {
  ready: 0,
  drafting: 1,
  idea: 2,
  published: 3,
}

const MONTH_CELL_VISIBLE_LIMIT = 3

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number)
  if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) {
    return new Date(y, m - 1, d)
  }
  return new Date()
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const base = parseIsoDate(iso)
  return formatIsoDate(new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays))
}

function shiftMonth(year: number, monthIndex: number, deltaMonths: number): { year: number; monthIndex: number } {
  const next = new Date(year, monthIndex + deltaMonths, 1)
  return { year: next.getFullYear(), monthIndex: next.getMonth() }
}

function formatMonthTitle(year: number, monthIndex: number): string {
  return `${year} 年 ${monthIndex + 1} 月`
}

function formatWeekRangeTitle(cells: readonly CalendarDayCell[]): string {
  const first = cells[0]
  const last = cells[cells.length - 1]
  if (!first || !last) return ""
  const start = parseIsoDate(first.date)
  const end = parseIsoDate(last.date)
  if (start.getFullYear() !== end.getFullYear()) {
    return `${start.getFullYear()} 年 ${start.getMonth() + 1} 月 ${start.getDate()} 日 – ${end.getFullYear()} 年 ${end.getMonth() + 1} 月 ${end.getDate()} 日`
  }
  return `${start.getMonth() + 1} 月 ${start.getDate()} 日 – ${end.getMonth() + 1} 月 ${end.getDate()} 日`
}

function formatShortCnDate(iso: string): string {
  const date = parseIsoDate(iso)
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`
}

function formatCompactMonthDay(iso: string): string {
  const date = parseIsoDate(iso)
  return `${date.getMonth() + 1}/${date.getDate()}`
}

function nextMondayIso(fromIso: string): string {
  const base = parseIsoDate(fromIso)
  const day = base.getDay() // 0=Sun..6=Sat
  const delta = day === 0 ? 1 : 8 - day
  return formatIsoDate(new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta))
}

function resolveArticleDateIso(raw: string, fallbackIso: string): string {
  if (!raw) return fallbackIso
  const matched = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/)
  if (matched) return matched[1]
  const parsed = new Date(raw)
  if (!Number.isNaN(parsed.getTime())) return formatIsoDate(parsed)
  return fallbackIso
}

function formatDateWithWeekday(iso: string): string {
  const date = parseIsoDate(iso)
  const weekdayIdx = (date.getDay() + 6) % 7
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${WEEKDAY_LABELS[weekdayIdx]}`
}

function formatUpdatedDate(raw: string): string {
  if (!raw) return "近期"
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 10)
  const nowYear = new Date().getFullYear()
  const month = parsed.getMonth() + 1
  const day = parsed.getDate()
  if (parsed.getFullYear() !== nowYear) {
    return `${parsed.getFullYear()}年${month}月${day}日`
  }
  return `${month}月${day}日`
}

function inferDefaultStatus(article: EditorialCalendarArticle): EditorialScheduleStatus {
  return article.wordCount >= 300 ? "drafting" : "idea"
}

function buildNewArticleId(scheduledDate: string, title: string): string {
  const compactDate = scheduledDate.replace(/-/g, "")
  const slug = slugifyArticleTitle(title, "article").slice(0, 36).replace(/-+$/g, "")
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 6)
      : Date.now().toString(36).slice(-6)
  return `${compactDate}-${slug || "article"}-${suffix}`
}

function sortScheduledArticles(items: EditorialCalendarArticle[]): EditorialCalendarArticle[] {
  return [...items].sort((a, b) => {
    const statusA = a.schedule ? STATUS_SORT_ORDER[a.schedule.status] : 9
    const statusB = b.schedule ? STATUS_SORT_ORDER[b.schedule.status] : 9
    if (statusA !== statusB) return statusA - statusB
    return (b.updatedAt || "").localeCompare(a.updatedAt || "")
  })
}

export default function EditorialCalendar() {
  const navigate = useNavigate()
  const modalTitleId = useId()
  const titleInputRef = useRef<HTMLInputElement>(null)

  const [todayIso] = useState<string>(() => formatIsoDate(new Date()))
  const initialDateObj = useMemo(() => parseIsoDate(todayIso), [todayIso])

  const [articles, setArticles] = useState<EditorialCalendarArticle[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [syncingPublished, setSyncingPublished] = useState(false)
  const [loadError, setLoadError] = useState("")

  const [viewMode, setViewMode] = useState<CalendarViewMode>("month")
  const [viewYear, setViewYear] = useState(() => initialDateObj.getFullYear())
  const [viewMonth, setViewMonth] = useState(() => initialDateObj.getMonth())
  const [anchorDate, setAnchorDate] = useState(todayIso)
  const [selectedDate, setSelectedDate] = useState(todayIso)
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("all")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [backlogFilter, setBacklogFilter] = useState<BacklogFilter>("all")
  const [backlogQuery, setBacklogQuery] = useState("")
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({})
  const [quickSchedulingId, setQuickSchedulingId] = useState<string | null>(null)
  const [draggingArticleId, setDraggingArticleId] = useState<string | null>(null)
  const [dragOverDate, setDragOverDate] = useState<string | null>(null)

  // Modal & Form State
  const [modal, setModal] = useState<ScheduleModalState>(null)
  const [formTitle, setFormTitle] = useState("")
  const [formTask, setFormTask] = useState("")
  const [formPickArticleId, setFormPickArticleId] = useState("")
  const [formDate, setFormDate] = useState(todayIso)
  const [formStatus, setFormStatus] = useState<EditorialScheduleStatus>("drafting")
  const [formPlatforms, setFormPlatforms] = useState<EditorialSchedulePlatform[]>(["wechat"])
  const [formNote, setFormNote] = useState("")
  const [savingModal, setSavingModal] = useState(false)
  const [removingSchedule, setRemovingSchedule] = useState(false)

  const loadCalendar = useCallback(async (opts?: { silent?: boolean }) => {
    if (opts?.silent) {
      setRefreshing(true)
    } else {
      setLoading(true)
    }
    try {
      const data = await fetchEditorialCalendar()
      setArticles(Array.isArray(data.articles) ? data.articles : [])
      setLoadError("")
    } catch (error) {
      const message = extractErrorMessage(error, "加载编辑部排期日历失败，请刷新重试")
      setLoadError(message)
      if (opts?.silent) {
        toast.error(message)
      }
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadCalendar()
  }, [loadCalendar])

  // 若已绑定公众号，首次进入本会话时静默同步草稿箱 / 已发布列表，避免漏标「已推送」
  useEffect(() => {
    const creds = loadWechatCredentials()
    if (!creds) return
    const cacheKey = `ecal_auto_sync_ts:${creds.appId}`
    try {
      const lastTs = Number(sessionStorage.getItem(cacheKey) || 0)
      if (Number.isFinite(lastTs) && Date.now() - lastTs < AUTO_SYNC_TTL_MS) return
      sessionStorage.setItem(cacheKey, String(Date.now()))
    } catch {
      // sessionStorage 不可用时跳过自动节流缓存
    }

    let cancelled = false
    void (async () => {
      try {
        const result = await syncEditorialPublished(getWechatHeaders())
        if (cancelled) return
        if (Array.isArray(result.articles)) {
          setArticles(result.articles)
        }
        if (result.syncedCount > 0) {
          toast.success(`已自动同步 ${result.syncedCount} 篇已推送文章到日历`)
        }
      } catch {
        // 后台静默同步失败不打断浏览，可随时手动点击「同步已推送」
      }
    })()

    return () => {
      cancelled = true
    }
  }, [])

  const handleSyncPublished = useCallback(async () => {
    if (syncingPublished) return
    setSyncingPublished(true)
    const creds = loadWechatCredentials()
    try {
      const result = await syncEditorialPublished(creds ? getWechatHeaders() : undefined)
      if (Array.isArray(result.articles)) {
        setArticles(result.articles)
      }
      if (creds) {
        try {
          sessionStorage.setItem(`ecal_auto_sync_ts:${creds.appId}`, String(Date.now()))
        } catch {
          // ignore
        }
      }

      if (result.syncedCount > 0) {
        const parts: string[] = []
        if (result.wechatDraftMatched > 0) parts.push(`微信草稿箱 ${result.wechatDraftMatched} 篇`)
        if (result.wechatPublishedMatched > 0) parts.push(`公众号已发布 ${result.wechatPublishedMatched} 篇`)
        const localCount = result.workflowMatched + result.analyticsMatched
        if (localCount > 0) parts.push(`本地记录 ${localCount} 篇`)
        const suffix = parts.length > 0 ? `（命中 ${parts.join("、")}）` : ""
        toast.success(`已同步 ${result.syncedCount} 篇为「已推送」${suffix}`)
      } else {
        toast.success(
          creds
            ? "已完成推送状态核对，当前日历已是最新"
            : "已同步本地推送记录（在账号页绑定公众号后，可额外同步草稿箱与已发布列表）",
        )
      }

      if (result.warnings.length > 0) {
        toast.info(result.warnings[0])
      }
    } catch (error) {
      toast.error(extractErrorMessage(error, "同步已推送状态失败，请稍后重试"))
    } finally {
      setSyncingPublished(false)
    }
  }, [syncingPublished])

  // Escape key closes modal cleanly
  useEffect(() => {
    if (!modal) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !savingModal && !removingSchedule) {
        setModal(null)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [modal, removingSchedule, savingModal])

  // Auto-focus title input when opening create modal in "new" tab
  useEffect(() => {
    if (modal?.kind === "create" && modal.tab === "new") {
      const timer = window.setTimeout(() => {
        titleInputRef.current?.focus()
      }, 40)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [modal])

  const articleById = useMemo(() => {
    const map = new Map<string, EditorialCalendarArticle>()
    for (const item of articles) {
      map.set(item.id, item)
    }
    return map
  }, [articles])

  const monthCells = useMemo(
    () => buildMonthGrid(viewYear, viewMonth, todayIso),
    [todayIso, viewMonth, viewYear],
  )

  const weekCells = useMemo(
    () => buildWeekGrid(anchorDate, todayIso),
    [anchorDate, todayIso],
  )

  const currentWeekCells = useMemo(
    () => buildWeekGrid(todayIso, todayIso),
    [todayIso],
  )

  const scheduledArticles = useMemo(
    () => articles.filter(article => Boolean(article.schedule)),
    [articles],
  )

  const unscheduledArticles = useMemo(
    () =>
      articles
        .filter(article => !article.schedule)
        .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "")),
    [articles],
  )

  const backlogCounts = useMemo(() => {
    let withBody = 0
    let outlineOnly = 0
    for (const article of unscheduledArticles) {
      if (article.wordCount > 0) withBody += 1
      else outlineOnly += 1
    }
    return {
      all: unscheduledArticles.length,
      withBody,
      outlineOnly,
    }
  }, [unscheduledArticles])

  const filteredBacklog = useMemo(() => {
    const keyword = backlogQuery.trim().toLowerCase()
    return unscheduledArticles.filter(article => {
      if (backlogFilter === "with-body" && article.wordCount <= 0) return false
      if (backlogFilter === "outline-only" && article.wordCount > 0) return false
      if (!keyword) return true
      return `${article.title} ${article.id}`.toLowerCase().includes(keyword)
    })
  }, [backlogFilter, backlogQuery, unscheduledArticles])

  const filteredScheduledByDate = useMemo(() => {
    const grouped = new Map<string, EditorialCalendarArticle[]>()
    for (const article of scheduledArticles) {
      const schedule = article.schedule
      if (!schedule) continue
      if (platformFilter !== "all" && !schedule.platforms.includes(platformFilter)) {
        continue
      }
      if (statusFilter !== "all" && schedule.status !== statusFilter) {
        continue
      }
      const list = grouped.get(schedule.scheduledDate)
      if (list) {
        list.push(article)
      } else {
        grouped.set(schedule.scheduledDate, [article])
      }
    }
    for (const [date, list] of grouped.entries()) {
      grouped.set(date, sortScheduledArticles(list))
    }
    return grouped
  }, [platformFilter, scheduledArticles, statusFilter])

  // KPI metrics (real editorial totals across all platforms)
  const kpiMetrics = useMemo(() => {
    const currentWeekSet = new Set(currentWeekCells.map(cell => cell.date))
    const activeMonthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-`

    let thisWeekCount = 0
    let thisMonthCount = 0
    let readyCount = 0
    let publishedCount = 0
    const statusCounts: Record<EditorialScheduleStatus, number> = {
      idea: 0,
      drafting: 0,
      ready: 0,
      published: 0,
    }

    for (const article of scheduledArticles) {
      const schedule = article.schedule
      if (!schedule) continue
      statusCounts[schedule.status] += 1
      if (currentWeekSet.has(schedule.scheduledDate)) thisWeekCount += 1
      if (schedule.scheduledDate.startsWith(activeMonthPrefix)) thisMonthCount += 1
      if (schedule.status === "ready") readyCount += 1
      if (schedule.status === "published") publishedCount += 1
    }

    return {
      thisWeekCount,
      thisMonthCount,
      readyCount,
      publishedCount,
      statusCounts,
      unscheduledCount: unscheduledArticles.length,
      totalScheduledCount: scheduledArticles.length,
    }
  }, [currentWeekCells, scheduledArticles, unscheduledArticles.length, viewMonth, viewYear])

  const visibleGridCount = useMemo(() => {
    const activeCells = viewMode === "month" ? monthCells : weekCells
    return activeCells.reduce(
      (sum, cell) => sum + (filteredScheduledByDate.get(cell.date)?.length ?? 0),
      0,
    )
  }, [filteredScheduledByDate, monthCells, viewMode, weekCells])

  const syncViewportToDate = useCallback((iso: string) => {
    const target = parseIsoDate(iso)
    setViewYear(target.getFullYear())
    setViewMonth(target.getMonth())
    setAnchorDate(iso)
    setSelectedDate(iso)
  }, [])

  const handleNavigatePrev = () => {
    if (viewMode === "month") {
      const next = shiftMonth(viewYear, viewMonth, -1)
      setViewYear(next.year)
      setViewMonth(next.monthIndex)
      setAnchorDate(formatIsoDate(new Date(next.year, next.monthIndex, 1)))
    } else {
      const nextAnchor = shiftIsoDate(anchorDate, -7)
      const parsed = parseIsoDate(nextAnchor)
      setAnchorDate(nextAnchor)
      setViewYear(parsed.getFullYear())
      setViewMonth(parsed.getMonth())
    }
  }

  const handleNavigateNext = () => {
    if (viewMode === "month") {
      const next = shiftMonth(viewYear, viewMonth, 1)
      setViewYear(next.year)
      setViewMonth(next.monthIndex)
      setAnchorDate(formatIsoDate(new Date(next.year, next.monthIndex, 1)))
    } else {
      const nextAnchor = shiftIsoDate(anchorDate, 7)
      const parsed = parseIsoDate(nextAnchor)
      setAnchorDate(nextAnchor)
      setViewYear(parsed.getFullYear())
      setViewMonth(parsed.getMonth())
    }
  }

  const handleJumpToday = () => {
    syncViewportToDate(todayIso)
  }

  const handleSwitchViewMode = (nextMode: CalendarViewMode) => {
    setViewMode(nextMode)
    if (nextMode === "week") {
      const selected = parseIsoDate(selectedDate)
      if (selected.getFullYear() === viewYear && selected.getMonth() === viewMonth) {
        setAnchorDate(selectedDate)
      } else {
        setAnchorDate(formatIsoDate(new Date(viewYear, viewMonth, 1)))
      }
    } else {
      const anchor = parseIsoDate(anchorDate)
      setViewYear(anchor.getFullYear())
      setViewMonth(anchor.getMonth())
    }
  }

  const openEditModal = useCallback(
    (article: EditorialCalendarArticle) => {
      const targetDate = article.schedule?.scheduledDate || selectedDate || todayIso
      setFormDate(targetDate)
      setFormStatus(article.schedule?.status || inferDefaultStatus(article))
      setFormPlatforms(
        article.schedule && article.schedule.platforms.length > 0
          ? [...article.schedule.platforms]
          : ["wechat"],
      )
      setFormNote(article.schedule?.note || "")
      setModal({ kind: "edit", articleId: article.id })
    },
    [selectedDate, todayIso],
  )

  const openCreateModal = useCallback(
    (dateIso?: string, tab: "new" | "existing" = "new") => {
      const targetDate = dateIso || selectedDate || todayIso
      setSelectedDate(targetDate)
      setFormTitle("")
      setFormTask("")
      setFormDate(targetDate)
      setFormStatus(tab === "new" ? "idea" : "drafting")
      setFormPlatforms(["wechat"])
      setFormNote("")
      setFormPickArticleId(unscheduledArticles[0]?.id || "")
      setModal({ kind: "create", initialDate: targetDate, tab })
    },
    [selectedDate, todayIso, unscheduledArticles],
  )

  const closeModal = () => {
    if (savingModal || removingSchedule) return
    setModal(null)
  }

  const applyScheduleToState = useCallback((articleId: string, schedule: EditorialScheduleItem | null) => {
    setArticles(prev =>
      prev.map(article =>
        article.id === articleId ? { ...article, schedule } : article,
      ),
    )
  }, [])

  const handleQuickScheduleToSelectedDate = async (article: EditorialCalendarArticle) => {
    if (quickSchedulingId) return
    const targetDate = selectedDate || todayIso
    setQuickSchedulingId(article.id)
    try {
      const saved = await upsertEditorialSchedule(article.id, {
        scheduledDate: targetDate,
        status: inferDefaultStatus(article),
        platforms: ["wechat"],
        note: "",
      })
      applyScheduleToState(article.id, saved)
      const activeCells = viewMode === "month" ? monthCells : weekCells
      const targetVisible = activeCells.some(cell => cell.date === targetDate)
      const label = targetDate === todayIso ? "今日" : formatShortCnDate(targetDate)
      toast.success(
        `已排入 ${label}：${article.title || "未命名草稿"}`,
        targetVisible
          ? undefined
          : {
              action: {
                label: "跳至该日",
                onClick: () => syncViewportToDate(targetDate),
              },
            },
      )
    } catch (error) {
      toast.error(extractErrorMessage(error, "排入日历失败，请重试"))
    } finally {
      setQuickSchedulingId(null)
    }
  }

  const handleQuickMarkPublished = async (article: EditorialCalendarArticle) => {
    if (quickSchedulingId) return
    const targetDate =
      article.schedule?.scheduledDate ||
      resolveArticleDateIso(article.updatedAt, selectedDate || todayIso)
    const platforms: EditorialSchedulePlatform[] =
      article.schedule && article.schedule.platforms.length > 0
        ? article.schedule.platforms
        : ["wechat"]
    setQuickSchedulingId(article.id)
    try {
      const saved = await upsertEditorialSchedule(article.id, {
        scheduledDate: targetDate,
        status: "published",
        platforms,
        note: article.schedule?.note || "已手动标为已推送",
      })
      applyScheduleToState(article.id, saved)
      toast.success(`已标为「已推送」（${formatShortCnDate(targetDate)}）`, {
        action: {
          label: "调整日期",
          onClick: () => openEditModal({ ...article, schedule: saved }),
        },
      })
    } catch (error) {
      toast.error(extractErrorMessage(error, "标记已推送失败，请重试"))
    } finally {
      setQuickSchedulingId(null)
    }
  }

  const handleDragStartArticle = (event: DragEvent, articleId: string) => {
    event.dataTransfer.setData("text/plain", articleId)
    event.dataTransfer.effectAllowed = "move"
    setDraggingArticleId(articleId)
  }

  const handleDragEndArticle = () => {
    setDraggingArticleId(null)
    setDragOverDate(null)
  }

  const handleDragOverCell = (event: DragEvent, dateIso: string) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = "move"
    if (dragOverDate !== dateIso) {
      setDragOverDate(dateIso)
    }
  }

  const handleDragLeaveCell = (event: DragEvent, dateIso: string) => {
    const related = event.relatedTarget as Node | null
    if (related && event.currentTarget.contains(related)) return
    if (dragOverDate === dateIso) {
      setDragOverDate(null)
    }
  }

  const handleDropOnDate = async (event: DragEvent, targetDate: string) => {
    event.preventDefault()
    const droppedId = event.dataTransfer.getData("text/plain") || draggingArticleId
    setDraggingArticleId(null)
    setDragOverDate(null)
    if (!droppedId) return
    const article = articleById.get(droppedId)
    if (!article) return
    if (article.schedule?.scheduledDate === targetDate) return

    const wasScheduled = Boolean(article.schedule)
    setQuickSchedulingId(article.id)
    try {
      const saved = await upsertEditorialSchedule(article.id, {
        scheduledDate: targetDate,
        status: article.schedule?.status || inferDefaultStatus(article),
        platforms:
          article.schedule && article.schedule.platforms.length > 0
            ? article.schedule.platforms
            : ["wechat"],
        note: article.schedule?.note || "",
      })
      applyScheduleToState(article.id, saved)
      setSelectedDate(targetDate)
      toast.success(
        `${wasScheduled ? "已改期至" : "已拖入"} ${formatShortCnDate(targetDate)}：${article.title || "未命名草稿"}`,
      )
    } catch (error) {
      toast.error(extractErrorMessage(error, "拖拽排期失败，请重试"))
    } finally {
      setQuickSchedulingId(null)
    }
  }

  const toggleFormPlatform = (platform: EditorialSchedulePlatform) => {
    setFormPlatforms(prev => {
      if (prev.includes(platform)) {
        if (prev.length <= 1) {
          toast.warn("请至少保留一个发布平台")
          return prev
        }
        return prev.filter(item => item !== platform)
      }
      return [...prev, platform]
    })
  }

  const dateShortcuts = useMemo(
    () => [
      { label: "今天", value: todayIso },
      { label: "明天", value: shiftIsoDate(todayIso, 1) },
      { label: "+3 天", value: shiftIsoDate(todayIso, 3) },
      { label: "下周一", value: nextMondayIso(todayIso) },
    ],
    [todayIso],
  )

  const handleSaveEditSchedule = async (overrideStatus?: EditorialScheduleStatus) => {
    if (modal?.kind !== "edit" || savingModal) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formDate)) {
      toast.warn("请选择有效的排期日期")
      return
    }
    if (formPlatforms.length === 0) {
      toast.warn("请至少选择一个发布平台")
      return
    }

    const finalStatus = overrideStatus || formStatus
    setSavingModal(true)
    try {
      const saved = await upsertEditorialSchedule(modal.articleId, {
        scheduledDate: formDate,
        status: finalStatus,
        platforms: formPlatforms,
        note: formNote.trim(),
      })
      applyScheduleToState(modal.articleId, saved)
      setSelectedDate(formDate)
      setModal(null)
      toast.success(
        finalStatus === "published"
          ? `已标为「已推送」（${formatShortCnDate(formDate)}）`
          : `已保存排期至 ${formatShortCnDate(formDate)}`,
      )
    } catch (error) {
      toast.error(extractErrorMessage(error, "保存排期失败，请稍后重试"))
    } finally {
      setSavingModal(false)
    }
  }

  const handleRemoveSchedule = async () => {
    if (modal?.kind !== "edit" || removingSchedule) return
    setRemovingSchedule(true)
    try {
      await deleteEditorialSchedule(modal.articleId)
      applyScheduleToState(modal.articleId, null)
      setModal(null)
      toast.success("已移回未排期草稿池")
    } catch (error) {
      toast.error(extractErrorMessage(error, "移除排期失败，请稍后重试"))
    } finally {
      setRemovingSchedule(false)
    }
  }

  const handleCreateOrAssign = async (openEditorAfter: boolean) => {
    if (modal?.kind !== "create" || savingModal) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formDate)) {
      toast.warn("请选择有效的排期日期")
      return
    }
    if (formPlatforms.length === 0) {
      toast.warn("请至少选择一个发布平台")
      return
    }

    if (modal.tab === "existing") {
      const target = articleById.get(formPickArticleId)
      if (!target) {
        toast.warn("请选择一篇未排期草稿")
        return
      }
      setSavingModal(true)
      try {
        const saved = await upsertEditorialSchedule(target.id, {
          scheduledDate: formDate,
          status: formStatus,
          platforms: formPlatforms,
          note: formNote.trim(),
        })
        applyScheduleToState(target.id, saved)
        syncViewportToDate(formDate)
        setModal(null)
        if (openEditorAfter) {
          toast.success(`已排入 ${formatShortCnDate(formDate)}，正在打开编辑器`)
          navigate(articleEditorUrl(target.id, { title: target.title }))
        } else {
          toast.success(`已排入 ${formatShortCnDate(formDate)}：${target.title || "未命名草稿"}`)
        }
      } catch (error) {
        toast.error(extractErrorMessage(error, "保存排期失败，请重试"))
      } finally {
        setSavingModal(false)
      }
      return
    }

    const cleanTitle = formTitle.trim()
    if (!cleanTitle) {
      toast.warn("请输入新稿件的标题")
      titleInputRef.current?.focus()
      return
    }

    setSavingModal(true)
    try {
      const articleId = buildNewArticleId(formDate, cleanTitle)
      await saveArticle(articleId, {
        title: cleanTitle,
        task: formTask.trim(),
        article: "",
      })
      const savedSchedule = await upsertEditorialSchedule(articleId, {
        scheduledDate: formDate,
        status: formStatus,
        platforms: formPlatforms,
        note: formNote.trim(),
      })

      const optimisticArticle: EditorialCalendarArticle = {
        id: articleId,
        title: cleanTitle,
        wordCount: 0,
        h2Count: 0,
        updatedAt: new Date().toISOString(),
        schedule: savedSchedule,
      }
      setArticles(prev => [optimisticArticle, ...prev.filter(item => item.id !== articleId)])
      syncViewportToDate(formDate)
      setModal(null)

      if (openEditorAfter) {
        toast.success(`已创建并排入 ${formatShortCnDate(formDate)}，正在进入编辑器`)
        navigate(articleEditorUrl(articleId, { title: cleanTitle }))
      } else {
        toast.success(`已创建并排入 ${formatShortCnDate(formDate)}`, {
          action: {
            label: "打开编辑",
            onClick: () => navigate(articleEditorUrl(articleId, { title: cleanTitle })),
          },
        })
        void loadCalendar({ silent: true })
      }
    } catch (error) {
      toast.error(extractErrorMessage(error, "创建排期稿件失败，请重试"))
    } finally {
      setSavingModal(false)
    }
  }

  const activeEditArticle = modal?.kind === "edit" ? articleById.get(modal.articleId) ?? null : null
  const toolbarTitle = viewMode === "month"
    ? formatMonthTitle(viewYear, viewMonth)
    : formatWeekRangeTitle(weekCells)

  const currentWeekRangeLabel = useMemo(() => {
    const first = currentWeekCells[0]?.date
    const last = currentWeekCells[currentWeekCells.length - 1]?.date
    if (!first || !last) return "周一至周日"
    return `${first.slice(5).replace("-", "/")} – ${last.slice(5).replace("-", "/")}`
  }, [currentWeekCells])

  return (
    <WorkspaceLayout activePath="/calendar" breadcrumb="编辑部日历">
      <main className="ecal-root">
        <div className="ws-page ecal-page">
          {/* ── Page Header ── */}
          <header className="ws-page-head">
            <div className="ws-page-head-copy">
              <h1 className="ws-page-title">编辑部排期日历</h1>
              <p className="ws-page-sub">
                把选题、草稿与待推送排进周 / 月节奏，一眼看清更新频率与跨平台状态
              </p>
            </div>
            <div className="ws-page-actions">
              <Button
                variant="secondary"
                disabled={syncingPublished || loading}
                onClick={() => void handleSyncPublished()}
                title="自动同步本地推送记录、微信草稿箱与已授权公众号发布列表为「已推送」"
              >
                {syncingPublished ? (
                  <RefreshCw size={14} className="ecal-spin" aria-hidden="true" />
                ) : (
                  <Download size={14} aria-hidden="true" />
                )}
                {syncingPublished ? "同步中…" : "同步已推送"}
              </Button>
              <Button
                variant="secondary"
                disabled={refreshing || loading}
                onClick={() => void loadCalendar({ silent: true })}
                aria-label="刷新排期数据"
              >
                <RefreshCw size={14} className={refreshing ? "ecal-spin" : ""} aria-hidden="true" />
                刷新
              </Button>
              <Button
                variant="primary"
                onClick={() => openCreateModal(selectedDate || todayIso, "new")}
              >
                <Plus size={15} aria-hidden="true" />
                新建排期稿件
              </Button>
            </div>
          </header>

          {loadError && (
            <div role="alert" className="ecal-error">
              <span className="ecal-error-copy">
                <AlertTriangle size={15} aria-hidden="true" />
                {loadError}
              </span>
              <Button variant="secondary" onClick={() => void loadCalendar()}>
                重新加载
              </Button>
            </div>
          )}

          {/* ── Unified 4-Column KPI Strip ── */}
          <section className="ecal-kpi-bar" aria-label="排期核心指标">
            <div className="ecal-kpi-cell">
              <span className="ecal-kpi-label">本周排期</span>
              <strong className="ecal-kpi-value">{kpiMetrics.thisWeekCount}</strong>
              <span className="ecal-kpi-sub">本周 {currentWeekRangeLabel}</span>
            </div>

            <div className="ecal-kpi-cell">
              <span className="ecal-kpi-label">本月排期</span>
              <strong className="ecal-kpi-value">{kpiMetrics.thisMonthCount}</strong>
              <span className="ecal-kpi-sub">{formatMonthTitle(viewYear, viewMonth)}节奏</span>
            </div>

            <div className="ecal-kpi-cell">
              <span className="ecal-kpi-label">已推送</span>
              <strong className="ecal-kpi-value ecal-kpi-value--brand">
                {kpiMetrics.publishedCount}
              </strong>
              <span className="ecal-kpi-sub">
                {kpiMetrics.readyCount > 0
                  ? `另有 ${kpiMetrics.readyCount} 篇待推送就绪`
                  : "推送草稿或发布后自动记入"}
              </span>
            </div>

            <div className="ecal-kpi-cell">
              <span className="ecal-kpi-label">未排期草稿</span>
              <strong className="ecal-kpi-value">{kpiMetrics.unscheduledCount}</strong>
              <span className="ecal-kpi-sub">
                {kpiMetrics.unscheduledCount > 0
                  ? "点选左侧日期后一键排入或拖入"
                  : "全部稿件均已进入排期"}
              </span>
            </div>
          </section>

          {/* ── Calendar Toolbar ── */}
          <section className="ecal-toolbar" aria-label="日历导航与筛选">
            <div className="ecal-toolbar-left">
              <div className="ecal-nav-group" role="group" aria-label="切换时间范围">
                <Button
                  variant="plain"
                  className="ecal-nav-btn"
                  aria-label={viewMode === "month" ? "上一月" : "上一周"}
                  onClick={handleNavigatePrev}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                </Button>
                <Button
                  variant="plain"
                  className="ecal-today-btn"
                  onClick={handleJumpToday}
                >
                  今天
                </Button>
                <Button
                  variant="plain"
                  className="ecal-nav-btn"
                  aria-label={viewMode === "month" ? "下一月" : "下一周"}
                  onClick={handleNavigateNext}
                >
                  <ChevronRight size={16} aria-hidden="true" />
                </Button>
              </div>
              <h2 className="ecal-period-title">{toolbarTitle}</h2>
              {(platformFilter !== "all" || statusFilter !== "all") && (
                <span className="ecal-filter-pill">
                  当前显示 {visibleGridCount} 篇
                  <Button
                    variant="plain"
                    className="ecal-filter-reset"
                    aria-label="清除全部筛选"
                    onClick={() => {
                      setPlatformFilter("all")
                      setStatusFilter("all")
                    }}
                  >
                    <X size={12} aria-hidden="true" />
                  </Button>
                </span>
              )}
            </div>

            <div className="ecal-toolbar-right">
              <div className="ecal-segmented" role="group" aria-label="平台筛选">
                {PLATFORM_FILTER_OPTIONS.map(option => (
                  <Button
                    key={option.id}
                    variant="plain"
                    className={`ecal-seg-btn${platformFilter === option.id ? " is-active" : ""}`}
                    aria-pressed={platformFilter === option.id}
                    onClick={() => setPlatformFilter(option.id)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>

              <div className="ecal-segmented" role="group" aria-label="视图切换">
                <Button
                  variant="plain"
                  className={`ecal-seg-btn${viewMode === "month" ? " is-active" : ""}`}
                  aria-pressed={viewMode === "month"}
                  onClick={() => handleSwitchViewMode("month")}
                >
                  月视图
                </Button>
                <Button
                  variant="plain"
                  className={`ecal-seg-btn${viewMode === "week" ? " is-active" : ""}`}
                  aria-pressed={viewMode === "week"}
                  onClick={() => handleSwitchViewMode("week")}
                >
                  周视图
                </Button>
              </div>
            </div>
          </section>

          {/* ── Main 2-Column Workspace (1fr 310px) ── */}
          <div className="ecal-workspace">
            {/* Left: Calendar Grid */}
            <section className="ecal-board" aria-label="排期网格">
              <div className="ecal-board-meta">
                <div className="ecal-legend" role="group" aria-label="按状态筛选">
                  {ALL_STATUSES.map(status => {
                    const meta = SCHEDULE_STATUS_META[status]
                    const active = statusFilter === status
                    const count = kpiMetrics.statusCounts[status]
                    return (
                      <Button
                        key={status}
                        variant="plain"
                        aria-pressed={active}
                        className={`ecal-legend-btn${active ? " is-active" : ""}`}
                        onClick={() => setStatusFilter(prev => (prev === status ? "all" : status))}
                        title={`点击仅查看「${meta.label}」`}
                      >
                        <span
                          className={`ecal-status-dot ecal-status-dot--${meta.tone}`}
                          aria-hidden="true"
                        />
                        <span>{meta.label}</span>
                        {count > 0 && <span className="ecal-legend-count">{count}</span>}
                      </Button>
                    )
                  })}
                </div>
                <span className="ecal-selected-hint">
                  目标日期：{selectedDate === todayIso ? `今天（${formatShortCnDate(selectedDate)}）` : formatShortCnDate(selectedDate)}
                </span>
              </div>

              {loading && articles.length === 0 ? (
                <div className="ecal-skeleton-grid" aria-busy="true" aria-label="正在加载排期日历">
                  {Array.from({ length: 14 }).map((_, idx) => (
                    <div key={idx} className="ecal-skeleton-cell" />
                  ))}
                </div>
              ) : viewMode === "month" ? (
                <div className="ecal-month-wrap">
                  <div className="ecal-weekdays" role="row">
                    {WEEKDAY_LABELS.map((label, idx) => (
                      <div
                        key={label}
                        role="columnheader"
                        className={`ecal-weekday${idx >= 5 ? " is-weekend" : ""}`}
                      >
                        {label}
                      </div>
                    ))}
                  </div>

                  <div className="ecal-month-grid" role="grid" aria-label={toolbarTitle}>
                    {monthCells.map(cell => {
                      const items = filteredScheduledByDate.get(cell.date) ?? []
                      const isSelected = cell.date === selectedDate
                      const isExpanded = Boolean(expandedDates[cell.date])
                      const visibleItems = isExpanded
                        ? items
                        : items.slice(0, MONTH_CELL_VISIBLE_LIMIT)
                      const hiddenCount = items.length - visibleItems.length
                      const monthLabel =
                        cell.dayOfMonth === 1
                          ? `${parseIsoDate(cell.date).getMonth() + 1}月`
                          : ""

                      return (
                        <div
                          key={cell.date}
                          role="gridcell"
                          aria-selected={isSelected}
                          className={[
                            "ecal-day-cell",
                            !cell.inCurrentMonth ? "is-outside" : "",
                            cell.isToday ? "is-today" : "",
                            isSelected ? "is-selected" : "",
                            dragOverDate === cell.date ? "is-drop-target" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onClick={() => setSelectedDate(cell.date)}
                          onDragOver={event => handleDragOverCell(event, cell.date)}
                          onDragLeave={event => handleDragLeaveCell(event, cell.date)}
                          onDrop={event => void handleDropOnDate(event, cell.date)}
                        >
                          <div className="ecal-day-head">
                            <span className="ecal-day-num-wrap">
                              <span className={`ecal-day-num${cell.isToday ? " is-today" : ""}`}>
                                {cell.dayOfMonth}
                              </span>
                              {monthLabel && (
                                <span className="ecal-day-month-tag">{monthLabel}</span>
                              )}
                            </span>

                            <Button
                              variant="plain"
                              className="ecal-day-add"
                              aria-label={`在 ${cell.date} 新建排期`}
                              title={`在 ${formatShortCnDate(cell.date)} 排期或新建稿件`}
                              onClick={event => {
                                event.stopPropagation()
                                openCreateModal(cell.date, "new")
                              }}
                            >
                              <Plus size={13} aria-hidden="true" />
                            </Button>
                          </div>

                          <div className="ecal-day-stack">
                            {visibleItems.map(article => {
                              const schedule = article.schedule
                              if (!schedule) return null
                              const statusMeta = SCHEDULE_STATUS_META[schedule.status]
                              return (
                                <div
                                  key={article.id}
                                  draggable
                                  onDragStart={event => handleDragStartArticle(event, article.id)}
                                  onDragEnd={handleDragEndArticle}
                                  className={`ecal-chip-drag${draggingArticleId === article.id ? " is-dragging" : ""}`}
                                >
                                  <Button
                                    variant="plain"
                                    className={`ecal-chip ecal-chip--${statusMeta.tone}`}
                                    title={`${article.title || "未命名稿件"} · ${statusMeta.label}（可拖拽改期）`}
                                    onClick={event => {
                                      event.stopPropagation()
                                      setSelectedDate(cell.date)
                                      openEditModal(article)
                                    }}
                                  >
                                    <span className="ecal-chip-top">
                                      <span
                                        className={`ecal-status-dot ecal-status-dot--${statusMeta.tone}`}
                                        aria-hidden="true"
                                      />
                                      <span className="ecal-chip-title">
                                        {article.title || "未命名稿件"}
                                      </span>
                                    </span>
                                    <span className="ecal-chip-platforms">
                                      {schedule.platforms.map(platform => (
                                        <span
                                          key={platform}
                                          className={`ecal-plat-mini ecal-plat-mini--${platform}`}
                                        >
                                          {PLATFORM_SHORT_LABELS[platform]}
                                        </span>
                                      ))}
                                    </span>
                                  </Button>
                                </div>
                              )
                            })}

                            {hiddenCount > 0 && (
                              <Button
                                variant="plain"
                                className="ecal-more-btn"
                                onClick={event => {
                                  event.stopPropagation()
                                  setExpandedDates(prev => ({ ...prev, [cell.date]: true }))
                                }}
                              >
                                +{hiddenCount} 篇更多
                              </Button>
                            )}

                            {isExpanded && items.length > MONTH_CELL_VISIBLE_LIMIT && (
                              <Button
                                variant="plain"
                                className="ecal-more-btn"
                                onClick={event => {
                                  event.stopPropagation()
                                  setExpandedDates(prev => ({ ...prev, [cell.date]: false }))
                                }}
                              >
                                收起
                              </Button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ) : (
                /* ── Week Agenda View ── */
                <div className="ecal-week-scroll">
                  <div className="ecal-week-grid" role="grid" aria-label={toolbarTitle}>
                    {weekCells.map((cell, idx) => {
                      const items = filteredScheduledByDate.get(cell.date) ?? []
                      const isSelected = cell.date === selectedDate
                      const parsed = parseIsoDate(cell.date)
                      return (
                        <div
                          key={cell.date}
                          role="gridcell"
                          aria-selected={isSelected}
                          className={[
                            "ecal-week-col",
                            cell.isToday ? "is-today" : "",
                            isSelected ? "is-selected" : "",
                            idx >= 5 ? "is-weekend" : "",
                            dragOverDate === cell.date ? "is-drop-target" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onClick={() => setSelectedDate(cell.date)}
                          onDragOver={event => handleDragOverCell(event, cell.date)}
                          onDragLeave={event => handleDragLeaveCell(event, cell.date)}
                          onDrop={event => void handleDropOnDate(event, cell.date)}
                        >
                          <div className="ecal-week-col-head">
                            <div className="ecal-week-day-info">
                              <span className="ecal-week-weekday">{WEEKDAY_LABELS[idx]}</span>
                              <div className="ecal-week-date-row">
                                <span
                                  className={`ecal-day-num${cell.isToday ? " is-today" : ""}`}
                                >
                                  {cell.dayOfMonth}
                                </span>
                                <span className="ecal-week-month">
                                  {parsed.getMonth() + 1}月
                                </span>
                              </div>
                            </div>
                            <Button
                              variant="plain"
                              className="ecal-day-add ecal-day-add--visible"
                              aria-label={`在 ${cell.date} 新建排期`}
                              title={`在 ${formatShortCnDate(cell.date)} 新建排期`}
                              onClick={event => {
                                event.stopPropagation()
                                openCreateModal(cell.date, "new")
                              }}
                            >
                              <Plus size={13} aria-hidden="true" />
                            </Button>
                          </div>

                          <div className="ecal-week-cards">
                            {items.length === 0 ? (
                              <div className="ecal-week-empty">
                                <span>暂无排期</span>
                              </div>
                            ) : (
                              items.map(article => {
                                const schedule = article.schedule
                                if (!schedule) return null
                                const statusMeta = SCHEDULE_STATUS_META[schedule.status]
                                return (
                                  <article
                                    key={article.id}
                                    draggable
                                    onDragStart={event => handleDragStartArticle(event, article.id)}
                                    onDragEnd={handleDragEndArticle}
                                    className={`ecal-agenda-card ecal-agenda-card--${statusMeta.tone}${draggingArticleId === article.id ? " is-dragging" : ""}`}
                                  >
                                    <Button
                                      variant="plain"
                                      className="ecal-agenda-main"
                                      onClick={event => {
                                        event.stopPropagation()
                                        setSelectedDate(cell.date)
                                        openEditModal(article)
                                      }}
                                    >
                                      <span
                                        className={`ecal-status-badge ecal-status-badge--${statusMeta.tone}`}
                                      >
                                        <span
                                          className={`ecal-status-dot ecal-status-dot--${statusMeta.tone}`}
                                          aria-hidden="true"
                                        />
                                        {statusMeta.shortLabel}
                                      </span>

                                      <strong className="ecal-agenda-title">
                                        {article.title || "未命名稿件"}
                                      </strong>

                                      <div className="ecal-agenda-meta">
                                        <span>
                                          {article.wordCount > 0
                                            ? `${article.wordCount.toLocaleString()} 字`
                                            : "待起草"}
                                        </span>
                                      </div>

                                      <div className="ecal-agenda-platforms">
                                        {schedule.platforms.map(platform => (
                                          <span
                                            key={platform}
                                            className={`ecal-plat-badge ecal-plat-badge--${platform}`}
                                          >
                                            {SCHEDULE_PLATFORM_LABELS[platform]}
                                          </span>
                                        ))}
                                      </div>

                                      {schedule.note && (
                                        <p className="ecal-agenda-note">{schedule.note}</p>
                                      )}
                                    </Button>

                                    <div className="ecal-agenda-foot">
                                      {schedule.status !== "published" && (
                                        <Button
                                          variant="plain"
                                          className="ecal-agenda-push-link"
                                          disabled={Boolean(quickSchedulingId)}
                                          onClick={event => {
                                            event.stopPropagation()
                                            void handleQuickMarkPublished(article)
                                          }}
                                        >
                                          <CheckCircle2 size={12} aria-hidden="true" />
                                          标已推送
                                        </Button>
                                      )}
                                      <Button
                                        variant="plain"
                                        className="ecal-agenda-edit-link"
                                        onClick={event => {
                                          event.stopPropagation()
                                          navigate(
                                            articleEditorUrl(article.id, {
                                              title: article.title,
                                            }),
                                          )
                                        }}
                                      >
                                        <PenLine size={12} aria-hidden="true" />
                                        打开编辑
                                      </Button>
                                    </div>
                                  </article>
                                )
                              })
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Right: Unscheduled Backlog Panel */}
            <aside className="ecal-backlog" aria-label="未排期草稿池">
              <div className="ecal-backlog-head">
                <div className="ecal-backlog-title-row">
                  <h2>未排期草稿池</h2>
                  <span className="ecal-backlog-count">{unscheduledArticles.length}</span>
                </div>
                <div className="ecal-backlog-target-row">
                  <span className="ecal-backlog-target">
                    目标日：<strong>{selectedDate === todayIso ? "今日" : formatShortCnDate(selectedDate)}</strong>
                    <span className="ecal-backlog-drag-hint">· 可拖拽排期</span>
                  </span>
                  {selectedDate !== todayIso && (
                    <Button
                      variant="plain"
                      className="ecal-backlog-reset-day"
                      onClick={() => syncViewportToDate(todayIso)}
                    >
                      回今日
                    </Button>
                  )}
                </div>

                <div className="ecal-backlog-search">
                  <Search size={14} aria-hidden="true" />
                  <Input
                    value={backlogQuery}
                    onChange={event => setBacklogQuery(event.target.value)}
                    placeholder="搜索未排期草稿标题…"
                    aria-label="搜索未排期草稿"
                  />
                  {backlogQuery && (
                    <Button
                      variant="plain"
                      className="ecal-search-clear"
                      aria-label="清空搜索"
                      onClick={() => setBacklogQuery("")}
                    >
                      <X size={13} aria-hidden="true" />
                    </Button>
                  )}
                </div>

                <div className="ecal-backlog-filters" role="group" aria-label="草稿内容筛选">
                  {(
                    [
                      { id: "all", label: "全部", count: backlogCounts.all },
                      { id: "with-body", label: "有正文", count: backlogCounts.withBody },
                      { id: "outline-only", label: "仅选题", count: backlogCounts.outlineOnly },
                    ] as const
                  ).map(tab => (
                    <Button
                      key={tab.id}
                      variant="plain"
                      aria-pressed={backlogFilter === tab.id}
                      className={`ecal-backlog-filter-btn${backlogFilter === tab.id ? " is-active" : ""}`}
                      onClick={() => setBacklogFilter(tab.id)}
                    >
                      <span>{tab.label}</span>
                      <span className="ecal-backlog-filter-num">{tab.count}</span>
                    </Button>
                  ))}
                </div>
              </div>

              <div className="ecal-backlog-body">
                {loading && articles.length === 0 ? (
                  <div className="ecal-backlog-skeleton">
                    <div className="ecal-skeleton-row" />
                    <div className="ecal-skeleton-row" />
                    <div className="ecal-skeleton-row" />
                  </div>
                ) : filteredBacklog.length === 0 ? (
                  <div className="ecal-backlog-empty">
                    <CalendarDays size={22} aria-hidden="true" />
                    <strong>
                      {backlogQuery || backlogFilter !== "all"
                        ? "没有匹配的未排期草稿"
                        : "草稿池已清空"}
                    </strong>
                    <p>
                      {backlogQuery || backlogFilter !== "all"
                        ? "试试换一个关键词，或重置筛选查看全部未排期稿件。"
                        : "当前所有稿件都已排入编辑部日历，随时可以直接新建排期稿件。"}
                    </p>
                    {backlogQuery || backlogFilter !== "all" ? (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setBacklogQuery("")
                          setBacklogFilter("all")
                        }}
                      >
                        重置筛选
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        onClick={() => openCreateModal(selectedDate || todayIso, "new")}
                      >
                        <Plus size={14} aria-hidden="true" />
                        新建排期稿件
                      </Button>
                    )}
                  </div>
                ) : (
                  <ul className="ecal-backlog-list">
                    {filteredBacklog.map(article => {
                      const isScheduling = quickSchedulingId === article.id
                      const quickLabel =
                        selectedDate === todayIso
                          ? "排入今日"
                          : `排入 ${formatCompactMonthDay(selectedDate)}`
                      return (
                        <li
                          key={article.id}
                          draggable={!quickSchedulingId}
                          onDragStart={event => handleDragStartArticle(event, article.id)}
                          onDragEnd={handleDragEndArticle}
                          className={`ecal-backlog-item${draggingArticleId === article.id ? " is-dragging" : ""}`}
                        >
                          <div className="ecal-backlog-item-top">
                            <span className="ecal-drag-handle" aria-hidden="true" title="拖拽至左侧日期格">
                              <GripVertical size={13} />
                            </span>
                            <Button
                              variant="plain"
                              className="ecal-backlog-item-title"
                              title={article.title || "未命名草稿"}
                              onClick={() =>
                                navigate(articleEditorUrl(article.id, { title: article.title }))
                              }
                            >
                              {article.title || "未命名草稿"}
                            </Button>
                            <Button
                              variant="plain"
                              className="ecal-backlog-open-icon"
                              aria-label={`打开编辑：${article.title || "未命名草稿"}`}
                              title="打开编辑页"
                              onClick={() =>
                                navigate(articleEditorUrl(article.id, { title: article.title }))
                              }
                            >
                              <ArrowUpRight size={14} aria-hidden="true" />
                            </Button>
                          </div>

                          <div className="ecal-backlog-meta">
                            <span>
                              <FileText size={11} aria-hidden="true" />
                              {article.wordCount > 0
                                ? `${article.wordCount.toLocaleString()} 字`
                                : "空白草稿"}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              <Clock size={11} aria-hidden="true" />
                              {formatUpdatedDate(article.updatedAt)}
                            </span>
                          </div>

                          <div className="ecal-backlog-actions">
                            <Button
                              variant="secondary"
                              className="ecal-backlog-btn ecal-backlog-btn--today"
                              disabled={Boolean(quickSchedulingId)}
                              onClick={() => void handleQuickScheduleToSelectedDate(article)}
                            >
                              {isScheduling ? "处理中…" : quickLabel}
                            </Button>
                            <Button
                              variant="ghost"
                              className="ecal-backlog-btn"
                              disabled={Boolean(quickSchedulingId)}
                              onClick={() => openEditModal(article)}
                            >
                              <Calendar size={12} aria-hidden="true" />
                              选日期
                            </Button>
                            <Button
                              variant="ghost"
                              className="ecal-backlog-btn ecal-backlog-btn--push"
                              disabled={Boolean(quickSchedulingId)}
                              title="直接标为已推送（自动按稿件更新时间记入日历）"
                              onClick={() => void handleQuickMarkPublished(article)}
                            >
                              <CheckCircle2 size={12} aria-hidden="true" />
                              已推送
                            </Button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </aside>
          </div>
        </div>
      </main>

      {/* ── Schedule Inspector / Quick-Create Modal ── */}
      {modal && (
        <div
          className="ecal-modal-backdrop"
          role="presentation"
          onClick={event => {
            if (event.target === event.currentTarget) closeModal()
          }}
        >
          <div
            className="ecal-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={modalTitleId}
          >
            <div className="ecal-modal-head">
              <div>
                <h2 id={modalTitleId} className="ecal-modal-title">
                  {modal.kind === "edit"
                    ? activeEditArticle?.schedule
                      ? "编辑排期计划"
                      : "安排发布日期"
                    : "新增日历排期"}
                </h2>
                <p className="ecal-modal-sub">
                  {modal.kind === "edit"
                    ? "调整发布日期、制作阶段、分发平台或编辑备注"
                    : `目标日期：${formatDateWithWeekday(formDate)}`}
                </p>
              </div>
              <Button
                variant="plain"
                className="ecal-modal-close"
                aria-label="关闭弹窗"
                disabled={savingModal || removingSchedule}
                onClick={closeModal}
              >
                <X size={16} aria-hidden="true" />
              </Button>
            </div>

            <div className="ecal-modal-body">
              {modal.kind === "edit" && activeEditArticle ? (
                <div className="ecal-inspector-banner">
                  <div className="ecal-inspector-banner-copy">
                    <strong>{activeEditArticle.title || "未命名草稿"}</strong>
                    <span>
                      {activeEditArticle.wordCount > 0
                        ? `${activeEditArticle.wordCount.toLocaleString()} 字`
                        : "空白草稿"}
                      {" · "}更新于 {formatUpdatedDate(activeEditArticle.updatedAt)}
                    </span>
                  </div>
                  <div className="ecal-inspector-actions">
                    <Button
                      variant="secondary"
                      className="ecal-inspector-open"
                      onClick={() => {
                        setModal(null)
                        navigate(
                          articleEditorUrl(activeEditArticle.id, {
                            title: activeEditArticle.title,
                          }),
                        )
                      }}
                    >
                      <PenLine size={13} aria-hidden="true" />
                      编辑
                    </Button>
                    <Button
                      variant="secondary"
                      className="ecal-inspector-open ecal-inspector-push"
                      onClick={() => {
                        setModal(null)
                        navigate(
                          articleEditorUrl(activeEditArticle.id, {
                            title: activeEditArticle.title,
                            platform: formPlatforms[0] || "wechat",
                          }),
                        )
                      }}
                    >
                      <Send size={13} aria-hidden="true" />
                      去推送
                    </Button>
                  </div>
                </div>
              ) : null}

              {modal.kind === "create" && (
                <>
                  {unscheduledArticles.length > 0 && (
                    <div className="ecal-modal-tabs" role="tablist" aria-label="排期方式">
                      <Button
                        variant="plain"
                        role="tab"
                        aria-selected={modal.tab === "new"}
                        className={`ecal-modal-tab${modal.tab === "new" ? " is-active" : ""}`}
                        onClick={() => {
                          setModal({ ...modal, tab: "new" })
                          setFormStatus("idea")
                        }}
                      >
                        新建排期稿件
                      </Button>
                      <Button
                        variant="plain"
                        role="tab"
                        aria-selected={modal.tab === "existing"}
                        className={`ecal-modal-tab${modal.tab === "existing" ? " is-active" : ""}`}
                        onClick={() => {
                          const firstUnscheduled = unscheduledArticles[0]
                          setModal({ ...modal, tab: "existing" })
                          if (firstUnscheduled) {
                            setFormPickArticleId(prev => prev || firstUnscheduled.id)
                            setFormStatus(inferDefaultStatus(firstUnscheduled))
                          }
                        }}
                      >
                        从草稿池排入 ({unscheduledArticles.length})
                      </Button>
                    </div>
                  )}

                  {modal.tab === "new" ? (
                    <>
                      <label className="ecal-field">
                        <span className="ecal-field-label">
                          稿件标题 <em className="ecal-required">*</em>
                        </span>
                        <Input
                          ref={titleInputRef}
                          value={formTitle}
                          maxLength={120}
                          onChange={event => setFormTitle(event.target.value)}
                          placeholder="输入暂定标题，如：为什么 2026 年做内容更看重复利？"
                          onKeyDown={event => {
                            if (event.key === "Enter" && !event.shiftKey) {
                              event.preventDefault()
                              void handleCreateOrAssign(false)
                            }
                          }}
                        />
                      </label>

                      <label className="ecal-field">
                        <span className="ecal-field-label">
                          选题与写作任务 <small>可选，将同步到编辑器任务栏</small>
                        </span>
                        <Textarea
                          value={formTask}
                          rows={2}
                          maxLength={2000}
                          onChange={event => setFormTask(event.target.value)}
                          placeholder="记录想切入的角度、关键数据或读者痛点…"
                        />
                      </label>
                    </>
                  ) : (
                    <label className="ecal-field">
                      <span className="ecal-field-label">选择未排期草稿</span>
                      <SelectField
                        value={formPickArticleId}
                        onChange={event => {
                          const nextId = event.target.value
                          setFormPickArticleId(nextId)
                          const picked = articleById.get(nextId)
                          if (picked) {
                            setFormStatus(inferDefaultStatus(picked))
                          }
                        }}
                      >
                        {unscheduledArticles.map(article => (
                          <option key={article.id} value={article.id}>
                            {article.title || "未命名草稿"}（
                            {article.wordCount > 0 ? `${article.wordCount} 字` : "空白草稿"}）
                          </option>
                        ))}
                      </SelectField>
                    </label>
                  )}
                </>
              )}

              <div className="ecal-field">
                <span className="ecal-field-label">排期日期</span>
                <div className="ecal-date-picker-row">
                  <Input
                    type="date"
                    value={formDate}
                    onChange={event => setFormDate(event.target.value)}
                  />
                  <div className="ecal-date-shortcuts" role="group" aria-label="快捷日期">
                    {dateShortcuts.map(shortcut => (
                      <Button
                        key={shortcut.label}
                        variant="plain"
                        className={`ecal-date-chip${formDate === shortcut.value ? " is-active" : ""}`}
                        onClick={() => setFormDate(shortcut.value)}
                      >
                        {shortcut.label}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="ecal-field">
                <span className="ecal-field-label">制作状态</span>
                <div className="ecal-status-pills" role="group" aria-label="选择制作状态">
                  {ALL_STATUSES.map(status => {
                    const meta = SCHEDULE_STATUS_META[status]
                    const selected = formStatus === status
                    return (
                      <Button
                        key={status}
                        variant="plain"
                        aria-pressed={selected}
                        className={`ecal-status-pill ecal-status-pill--${meta.tone}${selected ? " is-selected" : ""}`}
                        onClick={() => setFormStatus(status)}
                      >
                        <span
                          className={`ecal-status-dot ecal-status-dot--${meta.tone}`}
                          aria-hidden="true"
                        />
                        <span>{meta.label}</span>
                      </Button>
                    )
                  })}
                </div>
              </div>

              <div className="ecal-field">
                <span className="ecal-field-label">
                  发布平台 <small>可多选，至少保留 1 个</small>
                </span>
                <div className="ecal-platform-pills" role="group" aria-label="选择发布平台">
                  {ALL_PLATFORMS.map(platform => {
                    const checked = formPlatforms.includes(platform)
                    return (
                      <Button
                        key={platform}
                        variant="plain"
                        aria-pressed={checked}
                        className={`ecal-plat-toggle ecal-plat-toggle--${platform}${checked ? " is-selected" : ""}`}
                        onClick={() => toggleFormPlatform(platform)}
                      >
                        {checked && <Check size={13} aria-hidden="true" />}
                        <span>
                          {platform === "toutiao"
                            ? "今日头条"
                            : SCHEDULE_PLATFORM_LABELS[platform]}
                        </span>
                      </Button>
                    )
                  })}
                </div>
              </div>

              <label className="ecal-field">
                <span className="ecal-field-label">
                  排期备注 <small>{formNote.length}/240</small>
                </span>
                <Textarea
                  value={formNote}
                  rows={3}
                  maxLength={240}
                  onChange={event => setFormNote(event.target.value)}
                  placeholder="例如：周五 18:00 推送、需配 2 张对比图、同步首发小红书…"
                />
              </label>
            </div>

            <div className="ecal-modal-foot">
              <div className="ecal-modal-foot-left">
                {modal.kind === "edit" && activeEditArticle?.schedule && (
                  <Button
                    variant="danger"
                    disabled={savingModal || removingSchedule}
                    onClick={() => void handleRemoveSchedule()}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    {removingSchedule ? "移回中…" : "移回未排期"}
                  </Button>
                )}
              </div>

              <div className="ecal-modal-foot-right">
                <Button
                  variant="ghost"
                  disabled={savingModal || removingSchedule}
                  onClick={closeModal}
                >
                  取消
                </Button>

                {modal.kind === "edit" ? (
                  <>
                    {formStatus !== "published" && (
                      <Button
                        variant="secondary"
                        disabled={savingModal || removingSchedule}
                        onClick={() => void handleSaveEditSchedule("published")}
                      >
                        <CheckCircle2 size={14} aria-hidden="true" />
                        标为已推送
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      disabled={savingModal || removingSchedule}
                      onClick={() => void handleSaveEditSchedule()}
                    >
                      {savingModal ? "保存中…" : "保存排期"}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="secondary"
                      disabled={savingModal}
                      onClick={() => void handleCreateOrAssign(true)}
                    >
                      <PenLine size={13} aria-hidden="true" />
                      {modal.tab === "new" ? "创建并去编辑" : "排期并去编辑"}
                    </Button>
                    <Button
                      variant="primary"
                      disabled={savingModal}
                      onClick={() => void handleCreateOrAssign(false)}
                    >
                      {savingModal ? "保存中…" : "保存排期"}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </WorkspaceLayout>
  )
}
