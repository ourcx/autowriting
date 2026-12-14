/**
 * DeepSeek Harness (DSH) 风格插件化并行 Agent 引擎核心类型
 * - 声明式工具插件 + 延迟分组加载 (deferred tool loading)
 * - 追加式会话日志 (append-only session log)，严格回传 DeepSeek reasoning_content
 * - 原生并行工具波次调度 + 多模态视觉观察 (image_url) 闭环
 */
import type { z } from "zod"
import type { ModelCapabilities } from "../../shared/modelCapabilities.ts"
import type { OpenAiToolCall } from "../utils/public.ts"

export type HarnessContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } }

export interface HarnessVisualObservation {
  label: string
  dataUrl: string
  detail?: "auto" | "low" | "high"
}

export interface HarnessMessage {
  role: "system" | "user" | "assistant" | "tool"
  content: string | HarnessContentPart[]
  /** DeepSeek 思考模式 + 工具调用多轮必传字段，必须原样保留在 assistant 历史中 */
  reasoning_content?: string
  tool_calls?: OpenAiToolCall[]
  tool_call_id?: string
}

export interface OpenAiFunctionToolDef {
  type: "function"
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export type HarnessToolGroup = "core" | "research" | "browser" | "vision" | "terminal"

export interface HarnessToolResult {
  text: string
  images?: HarnessVisualObservation[]
  /** 若返回 true，表示工具已达成终止条件（如 finish_research 校验通过） */
  stopLoop?: boolean
  status?: "done" | "failed" | "skipped"
}

export interface HarnessToolContext {
  signal: AbortSignal
  round: number
  toolCallId: string
  activateGroup: (_group: HarnessToolGroup) => string[]
}

export interface HarnessToolPlugin<TArgs = unknown> {
  name: string
  group: HarnessToolGroup
  description: string
  parameters: Record<string, unknown>
  schema: z.ZodType<TArgs>
  /** 只读且无共享浏览器/容器副作用的工具设为 true，可在同一轮并行执行 */
  concurrencySafe: boolean
  /** 延迟加载：默认仅在摘要目录中列出，激活所属分组后才下发完整 Schema */
  deferred?: boolean
  execute: (_args: TArgs, _ctx: HarnessToolContext) => Promise<HarnessToolResult>
}

export interface HarnessExecutedTool {
  toolCallId: string
  name: string
  argsRaw: string
  result: HarnessToolResult
  durationMs: number
  parallelWave: boolean
}

export interface HarnessModelTurnRequest {
  messages: HarnessMessage[]
  tools: OpenAiFunctionToolDef[]
  thinking: boolean
  parallelToolCalls: boolean
  round: number
  signal: AbortSignal
}

export interface HarnessModelTurnResponse {
  content: string
  reasoningContent?: string
  toolCalls: OpenAiToolCall[]
  finishReason?: string
}

export interface HarnessMetrics {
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

export interface HarnessLoopOptions {
  capabilities: ModelCapabilities
  enableThinking: boolean
  maxRounds: number
  signal: AbortSignal
  modelTurn: (_req: HarnessModelTurnRequest) => Promise<HarnessModelTurnResponse>
  onWaveStart?: (_info: { round: number; names: string[]; parallel: boolean }) => void
  onThinking?: (_info: { round: number; preview: string; chars: number }) => void
  onTextWithoutTools?: (_text: string, _round: number) => "stop" | "nudge"
}
