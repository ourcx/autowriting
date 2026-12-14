#!/usr/bin/env node
/**
 * Dashy MCP Server (stdio JSON-RPC 2.0, zero external dependencies, Node 20+)
 *
 * 将 Dashy 现有 Agent API 封装为标准 Model Context Protocol (MCP) 工具集，
 * 可在 Cursor / Claude Desktop / Antigravity / Windsurf 对话中一句话创建草稿、
 * 查看往期文章、套用编辑部刊物样式并执行 AI 智能版式编排。
 *
 * 环境变量：
 *   DASHY_URL        Dashy 服务地址，默认 https://0oq8he.site
 *   DASHY_AGENT_KEY  服务端 AGENT_API_KEY（切勿硬编码进代码或仓库）
 */

import { stdin, stdout, stderr, env } from "node:process"

const SERVER_INFO = {
  name: "dashy-mcp-server",
  version: "1.0.0",
}

const PROTOCOL_VERSION = "2024-11-05"

const BASE_URL = (env.DASHY_URL || "https://0oq8he.site").replace(/\/+$/, "")
const AGENT_KEY = (env.DASHY_AGENT_KEY || "").trim()

const TOOLS = [
  {
    name: "dashy_status",
    description: "检查 Dashy MCP 连接状态、当前绑定账号与可用能力清单。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "dashy_list_articles",
    description: "列出 Dashy 工作台里最近的文章草稿（返回 articleId、标题、状态与创建时间）。",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          description: "返回条数上限（1–50，默认 15）",
          minimum: 1,
          maximum: 50,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "dashy_get_article",
    description: "读取指定文章的标题、写作目标（task）、参考素材（materials）与 Markdown 正文。",
    inputSchema: {
      type: "object",
      properties: {
        articleId: {
          type: "string",
          description: "文章 ID（可先调用 dashy_list_articles 获取）",
        },
      },
      required: ["articleId"],
      additionalProperties: false,
    },
  },
  {
    name: "dashy_save_article",
    description:
      "在 Dashy 工作台创建新草稿或更新已有文章（可将 Cursor/Claude/Antigravity 中的讨论整理成公众号草稿与素材，随后打开工作台一键排版推送微信草稿箱）。",
    inputSchema: {
      type: "object",
      properties: {
        articleId: {
          type: "string",
          description: "可选；留空时自动按今天日期生成唯一文章 ID（如 20261214-mcp-xxxx）",
        },
        title: {
          type: "string",
          description: "文章标题（建议 <= 28 字，适配微信公众号黄金两行）",
        },
        article: {
          type: "string",
          description: "Markdown 正文（支持 ## 章节、==高亮==、[!SUMMARY]、[!METRICS]、mermaid/chart 图表）",
        },
        task: {
          type: "string",
          description: "可选；写作目标、读者定位或改稿要求",
        },
        materials: {
          type: "string",
          description: "可选；对话摘录、事实数据或参考链接素材",
        },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    name: "dashy_list_templates",
    description: "列出 Dashy 可用的公众号刊物排版主题（编辑部专栏、晚点深度、少数派评测、单读人文等）。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "dashy_enhance_layout",
    description: "调用 Dashy 刊物级排版导演，在不改动事实和图片的前提下，为 Markdown 正文拆长段、补导读卡、指标条与荧光高亮。",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "文章标题（可选）" },
        content: { type: "string", description: "需要优化版式的 Markdown 正文" },
        mode: {
          type: "string",
          enum: ["editorial", "deep-read", "tutorial", "story"],
          description: "版式风格：editorial（编辑部专栏）、deep-read（商业深度）、tutorial（实用教程）、story（人文叙事）",
        },
      },
      required: ["content"],
      additionalProperties: false,
    },
  },
]

function buildArticleId() {
  const d = new Date()
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`
  const suffix = Math.random().toString(36).slice(2, 8)
  return `${ymd}-mcp-${suffix}`
}

async function dashyFetch(method, apiPath, body) {
  if (!AGENT_KEY) {
    throw new Error("未配置环境变量 DASHY_AGENT_KEY，请在 MCP 客户端配置中填入服务端 AGENT_API_KEY。")
  }
  const url = `${BASE_URL}${apiPath}`
  const headers = {
    "X-Agent-Api-Key": AGENT_KEY,
    Accept: "application/json",
  }
  if (body !== undefined) headers["Content-Type"] = "application/json"

  const resp = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45_000),
  })

  const text = await resp.text()
  let parsed
  try {
    parsed = text ? JSON.parse(text) : {}
  } catch {
    parsed = { raw: text }
  }
  if (!resp.ok) {
    const errMsg = parsed?.error || parsed?.message || `HTTP ${resp.status}`
    throw new Error(`Dashy API 调用失败 (${resp.status}): ${errMsg}`)
  }
  return parsed
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "dashy_status": {
      const data = await dashyFetch("GET", "/api/agent/status")
      return { baseUrl: BASE_URL, ...data }
    }
    case "dashy_list_articles": {
      const list = await dashyFetch("GET", "/api/articles")
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 15))
      const items = Array.isArray(list) ? list.slice(0, limit) : []
      return { total: Array.isArray(list) ? list.length : 0, articles: items }
    }
    case "dashy_get_article": {
      const articleId = String(args.articleId || "").trim()
      if (!articleId) throw new Error("缺少必填参数 articleId")
      return await dashyFetch("GET", `/api/articles/${encodeURIComponent(articleId)}`)
    }
    case "dashy_save_article": {
      const title = String(args.title || "").trim()
      if (!title) throw new Error("缺少必填参数 title")
      const articleId = String(args.articleId || "").trim() || buildArticleId()
      const payload = {
        title,
        article: typeof args.article === "string" ? args.article : "",
        task: typeof args.task === "string" ? args.task : "",
        materials: typeof args.materials === "string" ? args.materials : "",
      }
      const saved = await dashyFetch("POST", `/api/articles/${encodeURIComponent(articleId)}`, payload)
      return {
        articleId,
        editorUrl: `${BASE_URL}/articles/${encodeURIComponent(articleId)}`,
        publishUrl: `${BASE_URL}/articles/${encodeURIComponent(articleId)}?tab=publish`,
        saved,
      }
    }
    case "dashy_list_templates": {
      const list = await dashyFetch("GET", "/api/templates")
      return Array.isArray(list)
        ? list.map(t => ({ id: t.id, name: t.name, desc: t.desc, accentColor: t.accentColor, isBuiltin: t.isBuiltin }))
        : list
    }
    case "dashy_enhance_layout": {
      const content = String(args.content || "").trim()
      if (!content) throw new Error("缺少必填参数 content")
      return await dashyFetch("POST", "/api/enhance-layout", {
        title: typeof args.title === "string" ? args.title : "",
        content,
        mode: typeof args.mode === "string" ? args.mode : "editorial",
      })
    }
    default:
      throw new Error(`未知工具：${name}`)
  }
}

let useContentLengthFraming = false

function sendMessage(payload) {
  const json = JSON.stringify(payload)
  if (useContentLengthFraming) {
    const bytes = Buffer.byteLength(json, "utf8")
    stdout.write(`Content-Length: ${bytes}\r\n\r\n${json}`)
  } else {
    stdout.write(`${json}\n`)
  }
}

async function handleJsonRpc(msg) {
  if (!msg || typeof msg !== "object") return
  const { id, method, params } = msg

  // JSON-RPC notifications (no id) require no response
  if (id === undefined || id === null) return

  try {
    if (method === "initialize") {
      sendMessage({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      })
      return
    }
    if (method === "ping") {
      sendMessage({ jsonrpc: "2.0", id, result: {} })
      return
    }
    if (method === "tools/list") {
      sendMessage({ jsonrpc: "2.0", id, result: { tools: TOOLS } })
      return
    }
    if (method === "tools/call") {
      const toolName = String(params?.name || "")
      const toolArgs = params?.arguments && typeof params.arguments === "object" ? params.arguments : {}
      try {
        const output = await handleToolCall(toolName, toolArgs)
        sendMessage({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
          },
        })
      } catch (toolError) {
        sendMessage({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: toolError instanceof Error ? toolError.message : String(toolError),
              },
            ],
          },
        })
      }
      return
    }

    sendMessage({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    })
  } catch (err) {
    sendMessage({
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
    })
  }
}

// 同时兼容标准 MCP 换行 NDJSON 帧与 LSP 风格 Content-Length 帧
let buffer = Buffer.alloc(0)

function drainBuffer() {
  while (buffer.length > 0) {
    const strHead = buffer.subarray(0, Math.min(buffer.length, 64)).toString("utf8")
    if (/^Content-Length:\s*\d+/i.test(strHead)) {
      useContentLengthFraming = true
      const headerEnd = buffer.indexOf("\r\n\r\n")
      if (headerEnd === -1) return
      const headerText = buffer.subarray(0, headerEnd).toString("utf8")
      const lenMatch = /Content-Length:\s*(\d+)/i.exec(headerText)
      if (!lenMatch) {
        buffer = buffer.subarray(headerEnd + 4)
        continue
      }
      const contentLen = Number(lenMatch[1])
      const totalLen = headerEnd + 4 + contentLen
      if (buffer.length < totalLen) return
      const body = buffer.subarray(headerEnd + 4, totalLen).toString("utf8")
      buffer = buffer.subarray(totalLen)
      try {
        void handleJsonRpc(JSON.parse(body))
      } catch (e) {
        stderr.write(`[dashy-mcp] JSON parse error: ${e instanceof Error ? e.message : String(e)}\n`)
      }
      continue
    }

    const nlIdx = buffer.indexOf("\n")
    if (nlIdx === -1) return
    const line = buffer.subarray(0, nlIdx).toString("utf8").trim()
    buffer = buffer.subarray(nlIdx + 1)
    if (!line) continue
    try {
      void handleJsonRpc(JSON.parse(line))
    } catch (e) {
      stderr.write(`[dashy-mcp] JSON parse error: ${e instanceof Error ? e.message : String(e)}\n`)
    }
  }
}

stdin.on("data", chunk => {
  buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)])
  drainBuffer()
})

stdin.on("end", () => {
  process.exit(0)
})
