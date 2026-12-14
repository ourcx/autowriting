/**
 * 统一前沿并行 Agent 执行循环（DeepSeek Harness 风格）
 * - 支持原生并行工具调用 (parallel_tool_calls) 与交错思考 (reasoning_content)
 * - 遇到不支持 tools 参数的旧代理/Mock 端点时，首轮即识别并优雅退化至 JSON 模式
 */
import type { HarnessToolRegistry } from "./toolRegistry.ts"
import type { HarnessSessionLog } from "./sessionLog.ts"
import type { HarnessLoopOptions, HarnessMetrics } from "./types.ts"

export interface HarnessLoopRunResult {
  completed: boolean
  fallbackToJson: boolean
  fallbackReason?: string
  lastText: string
  metrics: HarnessMetrics
}

const TOOL_UNSUPPORTED_ERROR = /tools.*not support|tool_calls.*not support|function.?call.*not support|unrecognized request argument.*tools|unknown field.*tools|does not support tools|HTTP (?:400|422)/i

export async function runAgentHarnessLoop(
  registry: HarnessToolRegistry,
  sessionLog: HarnessSessionLog,
  options: HarnessLoopOptions & {
    compactThresholdChars?: number
    getStatusFooter?: () => string
  },
): Promise<HarnessLoopRunResult> {
  const {
    capabilities,
    enableThinking,
    maxRounds,
    signal,
    modelTurn,
    onWaveStart,
    onThinking,
    onTextWithoutTools,
    compactThresholdChars = capabilities.contextWindowTokens >= 500_000 ? 180_000 : 64_000,
    getStatusFooter,
  } = options

  const useThinking = enableThinking && capabilities.thinkingProtocol === "deepseek"
  let rounds = 0
  let toolCallsTotal = 0
  let parallelBatches = 0
  let maxBatchSize = 1
  let thinkingTurns = 0
  let lastText = ""
  let nudges = 0

  for (let round = 0; round < maxRounds; round++) {
    signal.throwIfAborted()
    sessionLog.compactIfNeeded(compactThresholdChars)
    rounds = round + 1

    const tools = registry.getOpenAiTools()
    let turnResp
    try {
      turnResp = await modelTurn({
        messages: sessionLog.getMessages(),
        tools,
        thinking: useThinking,
        parallelToolCalls: capabilities.parallelToolCalls,
        round,
        signal,
      })
    } catch (error) {
      signal.throwIfAborted()
      const msg = error instanceof Error ? error.message : String(error)
      // 仅在首轮尚未调用任何工具且上游明确不支持 tools 参数时降级到 JSON 动作模式
      if (round === 0 && toolCallsTotal === 0 && TOOL_UNSUPPORTED_ERROR.test(msg)) {
        return {
          completed: false,
          fallbackToJson: true,
          fallbackReason: msg,
          lastText,
          metrics: {
            engine: "json-fallback",
            modelProfile: capabilities.profileId,
            rounds,
            toolCallsTotal,
            parallelBatches,
            maxBatchSize,
            visualObservations: sessionLog.getVisualObservations(),
            thinkingTurns,
            deferredGroupsLoaded: registry.getActivatedDeferredGroups(),
            compactionCount: sessionLog.getCompactionCount(),
          },
        }
      }
      throw error
    }

    signal.throwIfAborted()
    if (turnResp.reasoningContent?.trim()) {
      thinkingTurns += 1
      onThinking?.({
        round,
        preview: turnResp.reasoningContent.trim().slice(0, 260),
        chars: turnResp.reasoningContent.length,
      })
    }
    if (turnResp.content?.trim()) {
      lastText = turnResp.content.trim()
    }

    // 情况 A：模型发起了原生工具调用（单个或多个并行 tool_calls）
    if (turnResp.toolCalls.length > 0) {
      sessionLog.appendAssistantTurn({
        content: turnResp.content,
        reasoningContent: capabilities.requiresReasoningPassback ? turnResp.reasoningContent : undefined,
        toolCalls: turnResp.toolCalls,
      })

      const waveResult = await registry.executeBatch(
        turnResp.toolCalls,
        round,
        signal,
        onWaveStart,
      )
      toolCallsTotal += waveResult.executed.length
      parallelBatches += waveResult.parallelBatches
      maxBatchSize = Math.max(maxBatchSize, waveResult.maxWaveSize)

      sessionLog.appendToolResults(waveResult.executed, {
        allowVision: capabilities.vision,
        statusFooter: getStatusFooter?.(),
      })

      if (waveResult.stopLoop) {
        return {
          completed: true,
          fallbackToJson: false,
          lastText,
          metrics: {
            engine: "native-parallel",
            modelProfile: capabilities.profileId,
            rounds,
            toolCallsTotal,
            parallelBatches,
            maxBatchSize,
            visualObservations: sessionLog.getVisualObservations(),
            thinkingTurns,
            deferredGroupsLoaded: registry.getActivatedDeferredGroups(),
            compactionCount: sessionLog.getCompactionCount(),
          },
        }
      }
      continue
    }

    // 情况 B：模型直接返回纯文本（未调用工具）
    sessionLog.appendAssistantTurn({
      content: turnResp.content,
      reasoningContent: undefined,
    })

    const decision = onTextWithoutTools?.(lastText, round) ?? "stop"
    if (decision === "stop" || ++nudges >= 2) {
      return {
        completed: true,
        fallbackToJson: false,
        lastText,
        metrics: {
          engine: "native-parallel",
          modelProfile: capabilities.profileId,
          rounds,
          toolCallsTotal,
          parallelBatches,
          maxBatchSize,
          visualObservations: sessionLog.getVisualObservations(),
          thinkingTurns,
          deferredGroupsLoaded: registry.getActivatedDeferredGroups(),
          compactionCount: sessionLog.getCompactionCount(),
        },
      }
    }
    sessionLog.appendUserText("请调用工具执行下一步调研，或调用 finish_research 提交最终写作方向与提纲要点。")
  }

  return {
    completed: false,
    fallbackToJson: false,
    lastText,
    metrics: {
      engine: "native-parallel",
      modelProfile: capabilities.profileId,
      rounds,
      toolCallsTotal,
      parallelBatches,
      maxBatchSize,
      visualObservations: sessionLog.getVisualObservations(),
      thinkingTurns,
      deferredGroupsLoaded: registry.getActivatedDeferredGroups(),
      compactionCount: sessionLog.getCompactionCount(),
    },
  }
}
