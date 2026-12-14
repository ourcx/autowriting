import assert from "node:assert/strict"
import http from "node:http"
import { spawn } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { buildDeterministicVoiceOutput, cleanSpokenFillerWords } from "../shared/voiceTranscript.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MCP_ENTRY = path.resolve(__dirname, "../../mcp-server/index.mjs")

// 1. 验证语音口述去口水话与确定性直出引擎
const dirtySpoken = "嗯，那个，就是说今天我们在广州东山口走了一下午，然后呢，怎么说呢，我觉得最好的散步节奏不是去打卡网红店，对吧，而是拐进一条安静的红砖巷子，在书店里翻完半本杂志。嗯，这个体验让我彻底想明白了一件事：写公众号也一样，给读者留白比硬塞干货重要得多。"
const cleaned = cleanSpokenFillerWords(dirtySpoken)
assert.ok(cleaned.removedFillerCount >= 4, `应去除至少 4 处口语卡顿，实际 ${cleaned.removedFillerCount}`)
assert.ok(cleaned.cleaned.includes("广州东山口"), "应保留一手真实场景")
assert.ok(!cleaned.cleaned.includes("怎么说呢"), "应去除口水话")

const matOut = buildDeterministicVoiceOutput({ transcript: dirtySpoken, mode: "materials" })
assert.match(matOut.result, /## 口述核心观点/)
const draftOut = buildDeterministicVoiceOutput({ transcript: dirtySpoken, mode: "draft", title: "慢走东山口的启发" })
assert.match(draftOut.result, /^# 慢走东山口的启发/)

// 2. 启动本地 Mock Dashy Agent API，对 mcp-server/index.mjs 做端到端 JSON-RPC stdio 协议测试
const savedPayloads = []
const mockServer = http.createServer((req, res) => {
  if (req.headers["x-agent-api-key"] !== "test-mcp-key-999") {
    res.writeHead(401, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ error: "unauthorized" }))
    return
  }
  if (req.method === "GET" && req.url === "/api/agent/status") {
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ enabled: true, user: { id: "u1", username: "admin", role: "admin" }, capabilities: { articles: [] } }))
    return
  }
  if (req.method === "POST" && req.url?.startsWith("/api/articles/")) {
    let body = ""
    req.on("data", chunk => { body += chunk })
    req.on("end", () => {
      savedPayloads.push({ url: req.url, body: JSON.parse(body) })
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ success: true }))
    })
    return
  }
  res.writeHead(404)
  res.end(JSON.stringify({ error: "not found" }))
})

await new Promise(resolve => mockServer.listen(0, "127.0.0.1", resolve))
const addr = mockServer.address()
const mockUrl = `http://127.0.0.1:${addr.port}`

const proc = spawn("node", [MCP_ENTRY], {
  env: { ...process.env, DASHY_URL: mockUrl, DASHY_AGENT_KEY: "test-mcp-key-999" },
  stdio: ["pipe", "pipe", "pipe"],
})

const responses = new Map()
let outBuf = ""
proc.stdout.on("data", chunk => {
  outBuf += chunk.toString("utf8")
  let idx
  while ((idx = outBuf.indexOf("\n")) !== -1) {
    const line = outBuf.slice(0, idx).trim()
    outBuf = outBuf.slice(idx + 1)
    if (!line) continue
    const msg = JSON.parse(line)
    if (msg.id !== undefined) responses.set(msg.id, msg)
  }
})

function sendRpc(id, method, params = {}) {
  proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000
    const poll = setInterval(() => {
      if (responses.has(id)) {
        clearInterval(poll)
        resolve(responses.get(id))
      } else if (Date.now() > deadline) {
        clearInterval(poll)
        reject(new Error(`RPC timeout for ${method}`))
      }
    }, 20)
  })
}

try {
  const initResp = await sendRpc(1, "initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0" } })
  assert.equal(initResp.result.serverInfo.name, "dashy-mcp-server")

  const listResp = await sendRpc(2, "tools/list")
  assert.equal(listResp.result.tools.length, 6, "Dashy MCP Server 应暴露 6 个工具")

  const statusResp = await sendRpc(3, "tools/call", { name: "dashy_status", arguments: {} })
  assert.ok(!statusResp.result.isError)
  const parsedStatus = JSON.parse(statusResp.result.content[0].text)
  assert.equal(parsedStatus.enabled, true)

  const saveResp = await sendRpc(4, "tools/call", {
    name: "dashy_save_article",
    arguments: { articleId: "20261214-mcp-demo", title: "MCP 对话直出草稿测试", article: "## 章节一\n\n来自对话的深度整理。" },
  })
  assert.ok(!saveResp.result.isError)
  assert.equal(savedPayloads.length, 1)
  assert.equal(savedPayloads[0].body.title, "MCP 对话直出草稿测试")

  console.log("dashy MCP & voice transcript tests passed:", {
    removedFillers: cleaned.removedFillerCount,
    mcpTools: listResp.result.tools.length,
    savedArticle: savedPayloads[0].body.title,
  })
} finally {
  proc.kill()
  mockServer.close()
}
