/**
 * 前沿大模型能力矩阵与 Agent Harness 适配配置
 * 重点针对 DeepSeek V4.1-Flash-1214 (deepseek-flash)、DeepSeek Reasoner、GPT-5/6、Claude 4、Gemini 2.5/3 等模型，
 * 统一判定原生并行工具调用、多模态视觉看图、深度思考 (thinking/reasoning_content) 与上下文窗口预算。
 */

export type ModelThinkingProtocol = "deepseek" | "openai-reasoning" | "none"

export type AgentHarnessMode = "auto" | "parallel" | "classic"

export interface ModelCapabilities {
  /** 标准化标识，例如 deepseek-v4.1-flash / deepseek-reasoner / frontier-multimodal / standard */
  profileId: string
  /** 面向管理后台与工作台展示的简短能力标签 */
  displayLabel: string
  /** 归属厂商家族 */
  family: "deepseek" | "openai" | "anthropic" | "gemini" | "zhipu" | "qwen" | "generic"
  /** 上下文窗口上限（tokens） */
  contextWindowTokens: number
  /** 是否支持原生 OpenAI/DeepSeek Function Calling (tools + tool_calls) */
  nativeToolCalling: boolean
  /** 是否针对并行工具调用做过优化（单轮可并行下发多个 tool_calls） */
  parallelToolCalls: boolean
  /** 是否支持原生多模态图片输入 (image_url) */
  vision: boolean
  /** 思考/推理协议 */
  thinkingProtocol: ModelThinkingProtocol
  /** 多轮工具调用中是否必须把 assistant.reasoning_content 原样传回（DeepSeek Thinking 强约束） */
  requiresReasoningPassback: boolean
  /** 是否支持追加式日志高命中 KV-Cache（如 DeepSeek CED 架构） */
  kvCacheFriendly: boolean
  /** 是否支持可视化代码生成 + 视觉自检闭环 */
  supportsVisualCraft: boolean
  /** 面向前端展示的能力徽章列表 */
  badges: string[]
}

export interface DeepSeekModelPreset {
  id: string
  label: string
  tagline: string
  recommended?: boolean
}

export const DEEPSEEK_MODEL_PRESETS: readonly DeepSeekModelPreset[] = [
  {
    id: "deepseek-flash",
    label: "deepseek-flash（V4.1-Flash-1214）",
    tagline: "1M 上下文 · 原生多模态看图 · 并行工具调用 · 深度思考",
    recommended: true,
  },
  {
    id: "deepseek-reasoner",
    label: "deepseek-reasoner",
    tagline: "深度推理长链思考 · 并行工具调用",
  },
  {
    id: "deepseek-chat",
    label: "deepseek-chat",
    tagline: "通用轻量高速对话与并行工具调用",
  },
] as const

export function resolveModelCapabilities(
  provider?: string,
  model?: string,
  baseUrl?: string,
): ModelCapabilities {
  const p = String(provider || "").trim().toLowerCase()
  const m = String(model || "").trim().toLowerCase()
  const u = String(baseUrl || "").trim().toLowerCase()

  const isDeepSeekProvider = p === "deepseek" || u.includes("api.deepseek.com")

  // 1. DeepSeek V4.1-Flash-1214 / V4 系列（官方 deepseek provider 默认映射 deepseek-flash）
  if (
    (isDeepSeekProvider && (!m || m.includes("flash") || m.includes("v4"))) ||
    /^deepseek-(?:flash|v4)/i.test(m)
  ) {
    return {
      profileId: "deepseek-v4.1-flash",
      displayLabel: "DeepSeek V4.1 Flash",
      family: "deepseek",
      contextWindowTokens: 1_048_576,
      nativeToolCalling: true,
      parallelToolCalls: true,
      vision: true,
      thinkingProtocol: "deepseek",
      requiresReasoningPassback: true,
      kvCacheFriendly: true,
      supportsVisualCraft: true,
      badges: ["1M 上下文", "原生多模态视觉", "并行工具调用", "深度思考", "追加式 KV-Cache"],
    }
  }

  // 2. DeepSeek Reasoner
  if (m.includes("deepseek-reasoner") || m.includes("deepseek-r1")) {
    return {
      profileId: "deepseek-reasoner",
      displayLabel: "DeepSeek Reasoner",
      family: "deepseek",
      contextWindowTokens: 131_072,
      nativeToolCalling: true,
      parallelToolCalls: true,
      vision: false,
      thinkingProtocol: "deepseek",
      requiresReasoningPassback: true,
      kvCacheFriendly: true,
      supportsVisualCraft: true,
      badges: ["128K 上下文", "并行工具调用", "深度思考", "追加式 KV-Cache"],
    }
  }

  // 3. DeepSeek Chat / V3
  if (isDeepSeekProvider || m.includes("deepseek")) {
    return {
      profileId: "deepseek-chat",
      displayLabel: "DeepSeek Chat",
      family: "deepseek",
      contextWindowTokens: 131_072,
      nativeToolCalling: true,
      parallelToolCalls: true,
      vision: false,
      thinkingProtocol: "deepseek",
      requiresReasoningPassback: true,
      kvCacheFriendly: true,
      supportsVisualCraft: true,
      badges: ["128K 上下文", "并行工具调用", "追加式 KV-Cache"],
    }
  }

  // 4. OpenAI GPT-4o / GPT-5 / GPT-6 / o3 / o4
  if (/^(?:gpt-(?:4o|4\.1|4\.5|5|6)|o[34])/.test(m) || (p === "openai" && !m)) {
    const isReasoning = /^(?:gpt-[56]|o[34])/.test(m)
    return {
      profileId: isReasoning ? "openai-frontier-reasoning" : "openai-multimodal",
      displayLabel: model || "OpenAI Multimodal",
      family: "openai",
      contextWindowTokens: /^gpt-(?:4\.1|5|6)/.test(m) ? 1_000_000 : 128_000,
      nativeToolCalling: true,
      parallelToolCalls: true,
      vision: true,
      thinkingProtocol: isReasoning ? "openai-reasoning" : "none",
      requiresReasoningPassback: false,
      kvCacheFriendly: true,
      supportsVisualCraft: true,
      badges: [
        /^gpt-(?:4\.1|5|6)/.test(m) ? "1M 上下文" : "128K 上下文",
        "多模态视觉",
        "并行工具调用",
        ...(isReasoning ? ["深度推理"] : []),
      ],
    }
  }

  // 5. Anthropic Claude 3.5 / 3.7 / 4 / 4.5
  if (/claude-(?:3\.[57]|4|sonnet|opus|haiku)/i.test(m)) {
    return {
      profileId: "anthropic-claude",
      displayLabel: model || "Claude",
      family: "anthropic",
      contextWindowTokens: 200_000,
      nativeToolCalling: true,
      parallelToolCalls: true,
      vision: true,
      thinkingProtocol: "none",
      requiresReasoningPassback: false,
      kvCacheFriendly: true,
      supportsVisualCraft: true,
      badges: ["200K 上下文", "多模态视觉", "并行工具调用"],
    }
  }

  // 6. Google Gemini 2 / 2.5 / 3
  if (/gemini-(?:2|3|pro|flash)/i.test(m)) {
    return {
      profileId: "google-gemini",
      displayLabel: model || "Gemini",
      family: "gemini",
      contextWindowTokens: 1_048_576,
      nativeToolCalling: true,
      parallelToolCalls: true,
      vision: true,
      thinkingProtocol: "none",
      requiresReasoningPassback: false,
      kvCacheFriendly: true,
      supportsVisualCraft: true,
      badges: ["1M 上下文", "原生多模态视觉", "并行工具调用"],
    }
  }

  // 7. 智谱 GLM-4V / GLM-4.5 / GLM-5
  if (p === "zhipu" || /^glm-/i.test(m)) {
    const hasVision = /glm-(?:4v|4\.5v|4\.6v|5)/i.test(m)
    return {
      profileId: hasVision ? "zhipu-vision" : "zhipu-glm",
      displayLabel: model || "智谱 GLM",
      family: "zhipu",
      contextWindowTokens: 131_072,
      nativeToolCalling: true,
      parallelToolCalls: true,
      vision: hasVision,
      thinkingProtocol: "none",
      requiresReasoningPassback: false,
      kvCacheFriendly: true,
      supportsVisualCraft: true,
      badges: ["128K 上下文", ...(hasVision ? ["多模态视觉"] : []), "并行工具调用"],
    }
  }

  // 8. 通义千问 Qwen VL / Qwen3
  if (/qwen/i.test(m)) {
    const hasVision = /vl|omni/i.test(m)
    return {
      profileId: hasVision ? "qwen-vision" : "qwen-standard",
      displayLabel: model || "Qwen",
      family: "qwen",
      contextWindowTokens: 131_072,
      nativeToolCalling: true,
      parallelToolCalls: true,
      vision: hasVision,
      thinkingProtocol: "none",
      requiresReasoningPassback: false,
      kvCacheFriendly: true,
      supportsVisualCraft: true,
      badges: ["128K 上下文", ...(hasVision ? ["多模态视觉"] : []), "并行工具调用"],
    }
  }

  // 9. 未知/自定义 OpenAI 兼容模型（默认走稳定兼容模式；管理员可在配置中手动切换并行模式）
  return {
    profileId: "generic-compat",
    displayLabel: model || "OpenAI 兼容模型",
    family: "generic",
    contextWindowTokens: 128_000,
    nativeToolCalling: false,
    parallelToolCalls: false,
    vision: /vision|vl|omni|multimodal/i.test(m),
    thinkingProtocol: "none",
    requiresReasoningPassback: false,
    kvCacheFriendly: true,
    supportsVisualCraft: true,
    badges: ["OpenAI 兼容"],
  }
}
