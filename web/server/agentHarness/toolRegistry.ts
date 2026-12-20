/**
 * 插件化工具注册中心（参考 DeepSeek Harness 插件架构 + 延迟工具加载）
 * - 支持按功能组 (core / research / browser / vision / terminal) 注册与按需激活
 * - 同一轮内连续的只读工具 (concurrencySafe=true) 自动组成并行波次 (Promise.all) 并发执行
 * - 有状态操作（浏览器点击/跳转、终端执行、结束决策）自动按序串行，杜绝竞态
 */
import { z } from "zod"
import type { OpenAiToolCall } from "../utils/public.ts"
import { captureToolSpan } from "../posthogAi.ts"
import type {
  HarnessExecutedTool,
  HarnessToolContext,
  HarnessToolGroup,
  HarnessToolPlugin,
  HarnessToolResult,
  OpenAiFunctionToolDef,
} from "./types.ts"

const GROUP_LABELS: Record<HarnessToolGroup, string> = {
  core: "核心控制",
  research: "检索与素材",
  browser: "动态网页浏览器操控",
  vision: "多模态视觉看图",
  terminal: "离线数据终端",
}

/** 每次工具执行上报为 PostHog $ai_span，与同一请求内的模型调用共享 trace */
function recordToolSpan(item: HarnessExecutedTool, round: number): void {
  captureToolSpan({
    toolCallId: item.toolCallId,
    name: item.name,
    round,
    argsRaw: item.argsRaw,
    outputText: item.result.text,
    durationMs: item.durationMs,
    status: item.result.status,
    parallel: item.parallelWave,
  })
}

export class HarnessToolRegistry {
  private readonly plugins = new Map<string, HarnessToolPlugin<unknown>>()
  private readonly activeGroups = new Set<HarnessToolGroup>(["core", "research"])
  private readonly activatedDeferredGroups = new Set<HarnessToolGroup>()

  register<TArgs>(plugin: HarnessToolPlugin<TArgs>): this {
    this.plugins.set(plugin.name, plugin as HarnessToolPlugin<unknown>)
    if (!plugin.deferred) {
      this.activeGroups.add(plugin.group)
    }
    return this
  }

  activateGroup(group: HarnessToolGroup): string[] {
    const added: string[] = []
    if (!this.activeGroups.has(group)) {
      this.activeGroups.add(group)
      this.activatedDeferredGroups.add(group)
    }
    for (const plugin of this.plugins.values()) {
      if (plugin.group === group) added.push(plugin.name)
    }
    return added
  }

  getActivatedDeferredGroups(): string[] {
    return [...this.activatedDeferredGroups]
  }

  /** 返回当前尚未激活的延迟分组摘要（用于极简提示模型按需加载） */
  getDeferredCatalogSummary(): string {
    const inactiveByGroup = new Map<HarnessToolGroup, string[]>()
    for (const plugin of this.plugins.values()) {
      if (!plugin.deferred || this.activeGroups.has(plugin.group)) continue
      const list = inactiveByGroup.get(plugin.group) || []
      list.push(plugin.name)
      inactiveByGroup.set(plugin.group, list)
    }
    if (!inactiveByGroup.size) return ""
    const lines = [...inactiveByGroup.entries()].map(
      ([group, names]) => `- ${group}（${GROUP_LABELS[group]}）：${names.join(", ")}`,
    )
    return `以下高级工具分组支持按需延迟加载（调用 activate_tool_group 立即解锁）：\n${lines.join("\n")}`
  }

  /** 导出当前活跃工具的 OpenAI / DeepSeek Function Schema */
  getOpenAiTools(): OpenAiFunctionToolDef[] {
    const defs: OpenAiFunctionToolDef[] = []
    const inactiveGroups = new Set<HarnessToolGroup>()
    for (const plugin of this.plugins.values()) {
      if (plugin.deferred && !this.activeGroups.has(plugin.group)) {
        inactiveGroups.add(plugin.group)
        continue
      }
      defs.push({
        type: "function",
        function: {
          name: plugin.name,
          description: plugin.description,
          parameters: plugin.parameters,
        },
      })
    }
    if (inactiveGroups.size > 0) {
      defs.push({
        type: "function",
        function: {
          name: "activate_tool_group",
          description: "按需加载高级工具分组（例如 browser 浏览器操控、vision 多模态看图、terminal 离线终端），减少上下文占用。",
          parameters: {
            type: "object",
            properties: {
              group: {
                type: "string",
                enum: [...inactiveGroups],
                description: "要激活的工具分组名",
              },
            },
            required: ["group"],
          },
        },
      })
    }
    return defs
  }

  private async runSingleCall(
    call: OpenAiToolCall,
    round: number,
    signal: AbortSignal,
    parallelWave: boolean,
  ): Promise<HarnessExecutedTool> {
    const startedAt = Date.now()
    const name = call.function.name
    const argsRaw = call.function.arguments || "{}"

    // 内置延迟工具分组激活器
    if (name === "activate_tool_group") {
      try {
        const parsed = z.object({
          group: z.enum(["core", "research", "browser", "vision", "terminal"]),
        }).parse(JSON.parse(argsRaw))
        const unlocked = this.activateGroup(parsed.group)
        return {
          toolCallId: call.id,
          name,
          argsRaw,
          durationMs: Date.now() - startedAt,
          parallelWave: false,
          result: {
            status: unlocked.length ? "done" : "skipped",
            text: unlocked.length
              ? `已激活 ${parsed.group} 分组工具：${unlocked.join("、")}。下一轮可直接调用。`
              : `分组 ${parsed.group} 当前没有可用工具。`,
          },
        }
      } catch {
        return {
          toolCallId: call.id,
          name,
          argsRaw,
          durationMs: Date.now() - startedAt,
          parallelWave: false,
          result: { status: "failed", text: "activate_tool_group 参数无效，请传入合法的 group 名称。" },
        }
      }
    }

    const plugin = this.plugins.get(name)
    if (!plugin) {
      return {
        toolCallId: call.id,
        name,
        argsRaw,
        durationMs: Date.now() - startedAt,
        parallelWave,
        result: { status: "failed", text: `工具「${name}」不存在或未启用，请使用当前已注册的工具。` },
      }
    }
    if (plugin.deferred && !this.activeGroups.has(plugin.group)) {
      this.activateGroup(plugin.group)
    }

    let parsedArgs: unknown
    try {
      const rawObj: unknown = argsRaw.trim() ? JSON.parse(argsRaw) : {}
      parsedArgs = plugin.schema.parse(rawObj)
    } catch (error) {
      const reason = error instanceof z.ZodError
        ? error.issues.map(issue => `${issue.path.join(".") || "参数"}: ${issue.message}`).join("；")
        : "参数不是合法 JSON"
      return {
        toolCallId: call.id,
        name,
        argsRaw,
        durationMs: Date.now() - startedAt,
        parallelWave,
        result: { status: "failed", text: `调用 ${name} 参数校验失败：${reason}` },
      }
    }

    const ctx: HarnessToolContext = {
      signal,
      round,
      toolCallId: call.id,
      activateGroup: group => this.activateGroup(group),
    }

    try {
      const result: HarnessToolResult = await plugin.execute(parsedArgs, ctx)
      return {
        toolCallId: call.id,
        name,
        argsRaw,
        durationMs: Date.now() - startedAt,
        parallelWave,
        result,
      }
    } catch (error) {
      signal.throwIfAborted()
      const message = error instanceof Error && error.message ? error.message : `工具 ${name} 执行未完成`
      return {
        toolCallId: call.id,
        name,
        argsRaw,
        durationMs: Date.now() - startedAt,
        parallelWave,
        result: { status: "failed", text: message },
      }
    }
  }

  /**
   * 按并发安全性自动切分波次执行：
   * - 连续的只读工具（如 search_web + read_material + read_source + inspect_image）并行运行
   * - 有状态工具（浏览器跳转/点击/截图、终端、结束决策）串行执行
   * - 返回结果严格维持原 tool_calls 顺序
   */
  async executeBatch(
    toolCalls: OpenAiToolCall[],
    round: number,
    signal: AbortSignal,
    onWaveStart?: (_info: { round: number; names: string[]; parallel: boolean }) => void,
  ): Promise<{
    executed: HarnessExecutedTool[]
    parallelBatches: number
    maxWaveSize: number
    stopLoop: boolean
  }> {
    const waves: Array<{ parallel: boolean; calls: OpenAiToolCall[] }> = []
    for (const call of toolCalls) {
      const plugin = this.plugins.get(call.function.name)
      const isParallelSafe = Boolean(plugin?.concurrencySafe)
      const prev = waves[waves.length - 1]
      if (isParallelSafe && prev && prev.parallel) {
        prev.calls.push(call)
      } else {
        waves.push({ parallel: isParallelSafe, calls: [call] })
      }
    }

    const executed: HarnessExecutedTool[] = []
    let parallelBatches = 0
    let maxWaveSize = 1
    let stopLoop = false

    for (const wave of waves) {
      signal.throwIfAborted()
      const isTrueParallel = wave.parallel && wave.calls.length > 1
      if (isTrueParallel) {
        parallelBatches += 1
        maxWaveSize = Math.max(maxWaveSize, wave.calls.length)
      }
      onWaveStart?.({
        round,
        names: wave.calls.map(c => c.function.name),
        parallel: isTrueParallel,
      })

      if (isTrueParallel) {
        const waveResults = await Promise.all(
          wave.calls.map(call => this.runSingleCall(call, round, signal, true)),
        )
        for (const item of waveResults) {
          executed.push(item)
          recordToolSpan(item, round)
          if (item.result.stopLoop) stopLoop = true
        }
      } else {
        for (const call of wave.calls) {
          signal.throwIfAborted()
          const item = await this.runSingleCall(call, round, signal, false)
          executed.push(item)
          recordToolSpan(item, round)
          if (item.result.stopLoop) stopLoop = true
        }
      }
    }

    return { executed, parallelBatches, maxWaveSize, stopLoop }
  }
}
