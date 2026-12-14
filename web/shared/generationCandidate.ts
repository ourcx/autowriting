import type {
  CandidateQualityReport,
  CandidateStageMetric,
  ExplorationPresetChoice,
  ExplorationPresetId,
} from "./writingExploration.ts"

export type { CandidateQualityReport, CandidateStageMetric, ExplorationPresetChoice, ExplorationPresetId }

export type CandidatePlatform = "wechat" | "toutiao"
export type CandidateTarget = CandidatePlatform | "both"
export type CandidateStatus = "queued" | "generating" | "complete" | "interrupted"
export type ArticleWritingMode = "standard" | "image_story"
export type ArticleImageMode = "none" | "web" | "generate"

export interface ArticleImage {
  id: string
  url: string
  alt: string
  source: "web" | "generated"
  sourceUrl?: string
  originalUrl?: string
  placement: string
}

export interface CandidateResearchSource {
  title: string
  url: string
  publishedAt?: string
  read: boolean
  scope?: "primary" | "background"
}

export type CandidateTraceStatus = "running" | "done" | "failed" | "skipped" | "interrupted" | "changes_requested"

export interface CandidateTraceSource {
  title: string
  url?: string
  articleId?: string
  publishedAt?: string
  scope?: "primary" | "background"
}

export interface CandidateTraceStep {
  id: string
  attempt: number
  title: string
  kind: "context" | "history" | "decision" | "search" | "read" | "find" | "browser" | "vision" | "terminal" | "image" | "outline" | "write" | "review" | "edit" | "verify"
  status: CandidateTraceStatus
  startedAt: string
  finishedAt?: string
  input?: string
  output?: string
  sources?: CandidateTraceSource[]
}

export interface CandidateHarnessMetrics {
  engine: "native-parallel" | "json-fallback"
  modelProfile: string
  rounds: number
  toolCallsTotal: number
  parallelBatches: number
  maxBatchSize: number
  visualObservations: number
  thinkingTurns: number
  deferredGroupsLoaded: string[]
  compactionCount: number
}

export interface GenerationCandidate {
  id: string
  batchId: string
  label: string
  platform: CandidatePlatform
  status: CandidateStatus
  content: string
  message: string
  createdAt: string
  updatedAt: string
  firstChunkAt?: string
  finishedAt?: string
  model?: string
  promptIds?: string[]
  pairId?: string
  referenceArticleIds?: string[]
  researchSources?: CandidateResearchSource[]
  trace?: CandidateTraceStep[]
  writingMode?: ArticleWritingMode
  imageMode?: ArticleImageMode
  imageCount?: number
  images?: ArticleImage[]
  imageMessage?: string
  /** 本篇候选采用的探索视角（犀利深评 / 人物叙事 / 反常识破局 / 朋友实话） */
  explorationPreset?: ExplorationPresetId
  /** 四维质量评估报告（说人话 / 开头抓力 / 观点锐度 / 事实扎实度） */
  qualityReport?: CandidateQualityReport
  /** 各写作阶段耗时与模型指标（供性能监控与后续 UI 展示） */
  stageMetrics?: CandidateStageMetric[]
  /** DeepSeek Harness 并行工具调用 / 多模态视觉 / 深度思考运行指标 */
  harnessMetrics?: CandidateHarnessMetrics
}

export interface CandidateInput {
  task: string
  materials: string
  /** 候选稿引用的只读素材分类版本；旧候选稿没有该字段时继续读取 materials。 */
  materialLibraryId?: string
  materialsOriginalLength?: number
  sourceArticle: string
  selectedRagContext: string
  referenceArticleIds: string[]
  platform: CandidateTarget
  count: number
  writingAgent?: boolean
  writingMode?: ArticleWritingMode
  imageMode?: ArticleImageMode
  imageCount?: number
  browserTools?: boolean
  terminalTools?: boolean
  /** 指定写作探索视角，或 "auto" 让同批次多篇候选自动分配不同视角 */
  explorationPreset?: ExplorationPresetChoice
  /** 兼容历史候选稿：旧版双平台任务的头条稿会读取同组公众号母稿。 */
  sourceCandidateId?: string
}

export interface CandidateEvent {
  event: "candidate" | "chunk" | "status" | "trace" | "done" | "error"
  candidate?: GenerationCandidate
  step?: CandidateTraceStep
  text?: string
  message?: string
}
