import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dashy-isolation-test-"))
process.env.DB_PATH = path.join(tmpDir, "app.db")
process.env.DATA_DIR = tmpDir
process.env.DRAFTS_DIR = path.join(tmpDir, "drafts")

const {
  db,
  createUser,
  findUserById,
  setUserDisabled,
  touchUserActivity,
  isUserEligibleForBackgroundTasks,
  setSetting,
  getSetting,
  upsertTemplate,
  listTemplates,
  deleteTemplate,
} = await import("../server/db.ts")
const {
  purgeUserLifecycle,
  exportUserAssets,
  importUserAssets,
} = await import("../server/userLifecycleService.ts")
const {
  wechatHtmlToMarkdown,
  importHistoryArticlesForUser,
} = await import("../server/historyImportService.ts")
const {
  savePlatformAIConfig,
  resolveEffectiveAIConfig,
  getUserRagConfigMasked,
  saveUserRagConfig,
} = await import("../server/aiPlatformConfig.ts")
const { resolveEmbeddingApiKey, resolveZhipuKnowledgeApiKey, hasArticleApiKey } = await import("../server/utils/providerKeys.ts")
const { hasZhipuKnowledge } = await import("../server/utils/zhipuKnowledge.ts")

try {
  // 1. 管理员配置平台 AI（写作 + 智谱公共 Key）以及管理员自己的 RAG 知识库
  savePlatformAIConfig({
    writing: {
      articleProvider: "openai-compat",
      articleModel: "gpt-4o-mini",
      articleBaseUrl: "https://api.example.com/v1",
    },
    rag: {
      embeddingBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
      embeddingModel: "embedding-3",
      zhipuKnowledgeMode: "hybrid",
      zhipuKnowledgeIds: "admin-kb-secret-001",
    },
    secrets: {
      articleApiKey: "sk-admin-shared-ai-key",
      zhipuApiKey: "zhipu-admin-public-key",
      embeddingApiKey: "emb-admin-private-key",
    },
  })

  // 2. 普通用户 A 解析生效配置：应共享管理员 AI 写作配置，但彻底隔离 RAG 与智谱云知识库
  const userACfg = resolveEffectiveAIConfig({ role: "user", userId: "user-a" })
  assert.equal(hasArticleApiKey(userACfg), true, "普通用户应能使用管理员共享的 AI 写作模型")
  assert.equal(userACfg.articleApiKey, "sk-admin-shared-ai-key")
  assert.equal(userACfg.ragIsolated, true, "普通用户必须开启 RAG 隔离标记")
  assert.equal(resolveEmbeddingApiKey(userACfg), "", "普通用户不得继承管理员 Embedding Key 或智谱 Key")
  assert.equal(resolveZhipuKnowledgeApiKey(userACfg), "", "普通用户不得继承管理员智谱云知识库 Key")
  assert.equal(hasZhipuKnowledge(userACfg), false, "普通用户不得命中管理员的智谱云知识库")
  assert.equal(userACfg.zhipuKnowledgeIds, "", "普通用户不得看到管理员知识库 ID")

  // 3. 普通用户 A 的脱敏配置视图：可自己编辑，且不泄露管理员密钥
  const userAViewBefore = getUserRagConfigMasked("user-a", "user")
  assert.equal(userAViewBefore.canEdit, true)
  assert.equal(userAViewBefore.isolated, true)
  assert.equal(userAViewBefore.ragReady, false)
  assert.equal(userAViewBefore.secrets.embeddingApiKey.configured, false)

  // 4. 普通用户 A 保存自己的独立知识库配置，不影响管理员也不泄露给用户 B
  saveUserRagConfig("user-a", "user", {
    rag: {
      embeddingBaseUrl: "https://api.siliconflow.cn/v1",
      embeddingModel: "BAAI/bge-m3",
      zhipuKnowledgeMode: "remote",
      zhipuKnowledgeIds: "user-a-kb-999",
    },
    embeddingApiKey: "sk-user-a-emb-only",
    zhipuKnowledgeApiKey: "sk-user-a-zhipu-kb",
  })

  const userACfgAfter = resolveEffectiveAIConfig({ role: "user", userId: "user-a" })
  assert.equal(resolveEmbeddingApiKey(userACfgAfter), "sk-user-a-emb-only")
  assert.equal(resolveZhipuKnowledgeApiKey(userACfgAfter), "sk-user-a-zhipu-kb")
  assert.equal(hasZhipuKnowledge(userACfgAfter), true)

  const userBCfg = resolveEffectiveAIConfig({ role: "user", userId: "user-b" })
  assert.equal(resolveEmbeddingApiKey(userBCfg), "", "用户 B 不得读到用户 A 的 Embedding Key")
  assert.equal(hasZhipuKnowledge(userBCfg), false, "用户 B 不得读到用户 A 的智谱云知识库")

  const adminCfg = resolveEffectiveAIConfig({ role: "admin", userId: "admin" })
  assert.equal(resolveEmbeddingApiKey(adminCfg), "emb-admin-private-key", "管理员配置不受普通用户保存影响")
  assert.equal(adminCfg.zhipuKnowledgeIds, "admin-kb-secret-001")

  // 5. 自定义样式模板按 userId 隔离
  upsertTemplate({
    id: "builtin-demo",
    name: "内置模板",
    desc: "全局可见",
    accentColor: "#065f46",
    css: "#wemd { color: #222; }",
    isBuiltin: true,
    createdAt: 1,
    updatedAt: 1,
  })
  upsertTemplate({
    id: "custom-a-1",
    name: "用户A私密样式",
    desc: "",
    accentColor: "#111",
    css: "#wemd { color: #111; }",
    isBuiltin: false,
    createdAt: 2,
    updatedAt: 2,
    userId: "user-a",
  })

  assert.equal(listTemplates("user-a").some(t => t.id === "custom-a-1"), true)
  assert.equal(listTemplates("user-b").some(t => t.id === "custom-a-1"), false, "用户 B 不应看到用户 A 的自定义样式")
  assert.equal(listTemplates("user-b").some(t => t.id === "builtin-demo"), true, "用户 B 应能看到内置样式")
  deleteTemplate("custom-a-1", "user-b")
  assert.equal(listTemplates("user-a").some(t => t.id === "custom-a-1"), true, "用户 B 不得删除用户 A 的自定义样式")

  // 6. 后台定时任务：跳过已禁用与长期不活跃用户
  createUser("user-a", "alice", "hash-a", "user", 5)
  createUser("user-b", "bob", "hash-b", "user", 5)
  assert.equal(isUserEligibleForBackgroundTasks("user-a").eligible, true, "新活跃用户允许跑后台定时任务")

  setUserDisabled("user-a", true)
  assert.deepEqual(isUserEligibleForBackgroundTasks("user-a"), { eligible: false, reason: "disabled" }, "已禁用用户必须跳过后台定时任务")
  setUserDisabled("user-a", false)

  const twentyDaysAgo = new Date(Date.now() - 20 * 86_400_000).toISOString()
  touchUserActivity("user-a", twentyDaysAgo, true)
  assert.deepEqual(
    isUserEligibleForBackgroundTasks("user-a", { inactiveDays: 14 }),
    { eligible: false, reason: "inactive" },
    "超过 14 天未活跃用户必须跳过后台定时任务",
  )
  touchUserActivity("user-a", new Date().toISOString(), true)
  assert.equal(isUserEligibleForBackgroundTasks("user-a", { inactiveDays: 14 }).eligible, true, "重新登录后应立即恢复后台任务资格")
  assert.deepEqual(isUserEligibleForBackgroundTasks("non-existent-user"), { eligible: false, reason: "not_found" })

  // 7. 个人资产导出与导入（不含密钥/Cookie，默认不覆盖，跨用户导入不冲突）
  const userAArticleDir = path.join(process.env.DRAFTS_DIR, "user-a", "20261216-demo")
  fs.mkdirSync(path.join(userAArticleDir, "prompt"), { recursive: true })
  fs.mkdirSync(path.join(userAArticleDir, "raw"), { recursive: true })
  fs.writeFileSync(path.join(userAArticleDir, "title.txt"), "测试导出标题", "utf-8")
  fs.writeFileSync(path.join(userAArticleDir, "raw", "article_raw.md"), "# 测试导出标题\n\n正文内容", "utf-8")
  setSetting("global_memory:user-a", "我是长期背景记忆")
  setSetting("topic_radar_sources:user-a", [{ id: "kw1", type: "keyword", label: "AI写作" }])

  const exportedA = exportUserAssets("user-a")
  assert.equal(exportedA.schemaVersion, 1)
  assert.equal(exportedA.articles.length, 1)
  assert.equal(exportedA.articles[0].title, "测试导出标题")
  assert.equal(exportedA.customTemplates.length, 1)
  assert.equal(exportedA.globalMemory, "我是长期背景记忆")
  assert.equal(JSON.stringify(exportedA).includes("emb-user-a-own-key"), false, "资产导出绝不能包含任何 API Key")

  const importRes1 = importUserAssets("user-b", exportedA)
  assert.equal(importRes1.articlesImported, 1)
  assert.equal(importRes1.templatesImported, 1)
  assert.equal(importRes1.globalMemoryUpdated, true)
  assert.equal(getSetting("global_memory:user-b"), "我是长期背景记忆")
  assert.equal(listTemplates("user-b").some(t => t.name === "用户A私密样式"), true)

  const importRes2 = importUserAssets("user-b", exportedA, { overwriteExisting: false })
  assert.equal(importRes2.articlesImported, 0)
  assert.equal(importRes2.articlesSkipped, 1, "重复导入默认跳过已有文章")

  // 7b. 公众号 HTML→Markdown 清洗与历史文章去重导入
  const md = wechatHtmlToMarkdown("<h2>开篇</h2><p>第一段<strong>重点</strong>内容</p><blockquote>引用句</blockquote><img data-src=\"https://mmbiz.qpic.cn/demo.jpg\" alt=\"配图\"/>")
  assert.equal(md.includes("## 开篇"), true)
  assert.equal(md.includes("**重点**"), true)
  assert.equal(md.includes("> 引用句"), true)
  assert.equal(md.includes("![配图](https://mmbiz.qpic.cn/demo.jpg)"), true)
  const histRes1 = importHistoryArticlesForUser("user-b", [
    { title: "我的往期爆款", content: md, source: "wechat_published", sourceId: "wx-pub-1" },
  ])
  assert.equal(histRes1.imported, 1)
  const histRes2 = importHistoryArticlesForUser("user-b", [
    { title: "我的往期爆款", content: md, source: "wechat_published", sourceId: "wx-pub-1" },
  ])
  assert.equal(histRes2.imported, 0)
  assert.equal(histRes2.skipped, 1, "相同历史文章不得重复导入")

  // 8. 删除用户全生命周期清理（DB + 私有 settings + 草稿目录 + RAG 索引目录），绝不影响其他用户
  const userARagDir = path.join(tmpDir, "rag_index_users", "user-a")
  const userBRagDir = path.join(tmpDir, "rag_index_users", "user-b")
  fs.mkdirSync(userARagDir, { recursive: true })
  fs.mkdirSync(userBRagDir, { recursive: true })
  fs.writeFileSync(path.join(userARagDir, "index_meta.json"), "{}", "utf-8")
  fs.writeFileSync(path.join(userBRagDir, "index_meta.json"), "{}", "utf-8")

  const purgeRes = purgeUserLifecycle("user-a")
  assert.equal(purgeRes.removedDraftsDir, true)
  assert.equal(purgeRes.removedRagIndexDir, true)
  assert.equal(purgeRes.deletedSettings >= 2, true)
  assert.equal(findUserById("user-a"), null, "用户 A 账号记录应被删除")
  assert.equal(getSetting("global_memory:user-a"), null, "用户 A 私有 settings 应被清理")
  assert.equal(fs.existsSync(path.join(process.env.DRAFTS_DIR, "user-a")), false, "用户 A 草稿目录应被清理")
  assert.equal(fs.existsSync(userARagDir), false, "用户 A RAG 目录应被清理")
  // 确认用户 B 完全不受影响
  assert.notEqual(findUserById("user-b"), null, "用户 B 不得受清理影响")
  assert.equal(getSetting("global_memory:user-b"), "我是长期背景记忆", "用户 B settings 不得受影响")
  assert.equal(fs.existsSync(path.join(process.env.DRAFTS_DIR, "user-b", "20261216-demo")), true, "用户 B 草稿目录不得受影响")
  assert.equal(fs.existsSync(userBRagDir), true, "用户 B RAG 目录不得受影响")

  console.log("✅ test-multi-user-isolation: AI 共享 + 知识库/RAG/自定义样式隔离 + 后台调度过滤 + 资产导入导出与注销清理断言全部通过")
} finally {
  db.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
