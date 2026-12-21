import { CheckCircle2, ClipboardList, Eye, FileText, FolderOpen, Inbox, PenLine, Send, type LucideIcon } from "lucide-react"
import type { ArticleWorkflowStage } from "../../../shared/articleWorkflow"

export type DashboardArticleStatus = ArticleWorkflowStage | "draft" | "generated" | "published"

const icons: Record<DashboardArticleStatus, LucideIcon> = {
  brief: ClipboardList,
  materials: FolderOpen,
  drafting: PenLine,
  draft: PenLine,
  review: Eye,
  generated: Eye,
  ready: Send,
  wechat_draft: Inbox,
  published: CheckCircle2,
}

interface ArticleStatusIconProps {
  status: DashboardArticleStatus
  size?: number
}

export default function ArticleStatusIcon({ status, size = 13 }: ArticleStatusIconProps) {
  const Icon = icons[status] || FileText
  return <Icon size={size} aria-hidden="true" focusable="false" />
}
