import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dashy-platform-config-test-"))
process.env.DATA_DIR = tmpDir
process.env.DRAFTS_DIR = path.join(tmpDir, "drafts")
process.env.PLATFORM_CONFIG_SECRET = "unit-test-secret-key"

const {
  getPlatformAIConfigDecrypted,
  getPlatformAIConfigMasked,
  getPublicPlatformStatus,
  maskSecret,
  resolveEffectiveAIConfig,
  resolveStageModelConfig,
  savePlatformAIConfig,
} = await import("../server/aiPlatformConfig.ts")

const {
  consumeUserArticleQuota,
  createUser,
  db,
  getSetting,
  getUserQuota,
  hasRemainingArticleQuota,
  setUserQuota,
} = await import("../server/db.ts")

try {
  // 1. 平台 AI 配置加密落盘且脱敏返回，绝不明文泄露
  const saved = savePlatformAIConfig({
    writing: {
      articleProvider: "deepseek",
      articleModel: "deepseek-v4-pro",
      researchModel: "deepseek-flash",
      polishModel: "claude-sonnet-4",
    },
    image: {
      coverProvider: "dashscope",
      inlineProvider: "zhipu",
      dashscopeModel: "wan2.6-t2i",
    },
    rag: {
      embeddingBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
      embeddingModel: "embedding-3",
      allowLocalFallback: false,
    },
    quota: {
      trialEnabled: true,
      defaultTrialArticles: 5,
    },
    secrets: {
      deepseekApiKey: "sk-test-deepseek-secret-987654",
      dashscopeApiKey: "sk-test-dashscope-123456",
      zhipuApiKey: "zhipu-key-abcdef123456",
    },
  })

  assert.equal(saved.secrets.deepseekApiKey.configured, true)
  assert.ok(saved.secrets.deepseekApiKey.masked.includes("****"))

  const rawStored = JSON.stringify(getSetting("platform_ai_config"))
  assert.ok(!rawStored.includes("sk-test-deepseek-secret-987654"), "SQLite 存储不得含明文 DeepSeek Key")
  assert.ok(!rawStored.includes("sk-test-dashscope-123456"), "SQLite 存储不得含明文 DashScope Key")

  const decrypted = getPlatformAIConfigDecrypted()
  assert.equal(decrypted.secrets.deepseekApiKey, "sk-test-deepseek-secret-987654")
  assert.equal(decrypted.secrets.dashscopeApiKey, "sk-test-dashscope-123456")

  const kept = savePlatformAIConfig({ secrets: { deepseekApiKey: "" }, clearSecrets: ["dashscopeApiKey"] })
  assert.equal(kept.secrets.deepseekApiKey.configured, true)
  assert.equal(kept.secrets.dashscopeApiKey.configured, false)
  assert.equal(getPlatformAIConfigMasked().secrets.dashscopeApiKey.configured, false)

  // 2. 普通用户强制使用平台托管凭据，禁止覆盖服务端 Key
  savePlatformAIConfig({
    writing: { articleProvider: "deepseek", articleModel: "deepseek-chat" },
    secrets: { deepseekApiKey: "sk-platform-real-key" },
  })
  const userCfg = resolveEffectiveAIConfig({
    role: "user",
    requestConfig: { articleApiKey: "sk-attacker-key", articleBaseUrl: "https://evil.test/v1" },
    requestDeepSeekKey: "sk-user-override",
  })
  assert.equal(userCfg.deepseekApiKey, "sk-platform-real-key")
  assert.notEqual(userCfg.articleBaseUrl, "https://evil.test/v1")

  const stageResearch = resolveStageModelConfig({ ...userCfg, researchModel: "deepseek-flash", polishModel: "gpt-4.5" }, "research")
  const stagePolish = resolveStageModelConfig({ ...userCfg, researchModel: "deepseek-flash", polishModel: "gpt-4.5" }, "polish")
  assert.equal(stageResearch.articleModel, "deepseek-flash")
  assert.equal(stagePolish.articleModel, "gpt-4.5")

  const status = getPublicPlatformStatus()
  assert.equal(status.managedByAdmin, true)
  assert.equal(status.articleReady, true)
  assert.ok(Array.isArray(status.imageProviders) && status.imageProviders.some(p => p.id === "dashscope"))

  // 3. 用户免费额度扣减、耗尽拦截与管理员调额
  createUser("u-trial-1", "trialuser", "hash", "user", 2)
  assert.deepEqual(getUserQuota("u-trial-1"), { total: 2, used: 0, remaining: 2, unlimited: false })
  assert.equal(hasRemainingArticleQuota("u-trial-1"), true)
  assert.equal(consumeUserArticleQuota("u-trial-1"), true)
  assert.equal(consumeUserArticleQuota("u-trial-1"), true)
  assert.equal(hasRemainingArticleQuota("u-trial-1"), false)
  assert.equal(consumeUserArticleQuota("u-trial-1"), false)

  setUserQuota("u-trial-1", -1)
  assert.equal(getUserQuota("u-trial-1").unlimited, true)
  assert.equal(hasRemainingArticleQuota("u-trial-1"), true)
  assert.equal(consumeUserArticleQuota("u-trial-1"), true)

  assert.deepEqual(maskSecret(""), { configured: false, masked: "" })
  assert.equal(maskSecret("short").configured, true)

  console.log("✅ test-platform-ai-config: 全部断言通过")
} finally {
  try { db.close() } catch { /* ignore */ }
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
