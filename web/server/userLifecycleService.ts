/**
 * 用户资产导入导出与全生命周期清理服务
 *
 * 职责：
 * 1. purgeUserLifecycle(userId)：删除用户时联动清理 SQLite 记录、私有 settings、草稿目录、个人 RAG 向量索引
 * 2. exportUserAssets(userId)：导出当前用户全部非敏感个人资产（文章 Markdown/任务/标题、自定义样式、写作档案、永久记忆、雷达关注源）
 * 3. importUserAssets(userId, payload)：校验并安全导入个人资产包（默认不覆盖已有同名文章/样式，绝不越权或覆盖内置模板）
 */
import fs from "fs"
import path from "path"
import { DATA_DIR, DRAFTS_DIR } from "./config.ts"
import {
  getSetting,
  listTemplates,
  purgeUserDatabaseRecords,
  setSetting,
  upsertTemplate,
} from "./db.ts"
import { logger } from "./logger.ts"
import { normalizeCreatorWritingProfile } from "../shared/contentProduction.ts"

const LOG_MODULE = "USER-LIFECYCLE"
const SAFE_ID_RE = /^[a-zA-Z0-9_\-\u4e00-\u9fa5]{1,120}$/
const SAFE_ARTICLE_DIR_RE = /^\d{8}[a-zA-Z0-9_\-\u4e00-\u9fa5]{0,80}$/
const MAX_IMPORT_ARTICLES = 500
const MAX_IMPORT_TEMPLATES = 100
const MAX_TEXT_FIELD_CHARS = 500_000

export interface ExportedArticleItem {
  dirName: string
  title: string
  task: string
  article: string
  xiaohongshu: string
}

export interface ExportedStyleTemplate {
  id: string
  name: string
  description: string
  accentColor: string
  css: string
}

export interface UserAssetBundle {
  schemaVersion: 1
  exportedAt: string
  articles: ExportedArticleItem[]
  customTemplates: ExportedStyleTemplate[]
  writingProfile: Record<string, unknown>
  globalMemory: string
  radarSources: unknown[]
}

export interface UserAssetImportResult {
  articlesImported: number
  articlesSkipped: number
  templatesImported: number
  templatesSkipped: number
  writingProfileUpdated: boolean
  globalMemoryUpdated: boolean
  radarSourcesUpdated: boolean
}

export interface UserPurgeResult {
  deletedSettings: number
  deletedRows: number
  removedDraftsDir: boolean
  removedRagIndexDir: boolean
}

function isSafeUserId(userId: string): boolean {
  return Boolean(userId) && SAFE_ID_RE.test(userId) && !userId.includes("..")
}

function resolveContainedPath(baseDir: string, childSegment: string): string | null {
  const baseResolved = path.resolve(baseDir)
  const target = path.resolve(baseResolved, childSegment)
  if (!target.startsWith(`${baseResolved}${path.sep}`)) return null
  return target
}

function safeReadUtf8(filePath: string): string {
  try {
    if (!fs.existsSync(filePath)) return ""
    return fs.readFileSync(filePath, "utf-8")
  } catch {
    return ""
  }
}

export function purgeUserLifecycle(userId: string): UserPurgeResult {
  if (!isSafeUserId(userId)) {
    throw new Error("无效的用户 ID，拒绝清理")
  }

  const dbResult = purgeUserDatabaseRecords(userId)

  let removedDraftsDir = false
  const userDraftsDir = resolveContainedPath(DRAFTS_DIR, userId)
  if (userDraftsDir && fs.existsSync(userDraftsDir)) {
    fs.rmSync(userDraftsDir, { recursive: true, force: true })
    removedDraftsDir = true
  }

  let removedRagIndexDir = false
  const ragUsersRoot = path.join(DATA_DIR, "rag_index_users")
  const userRagDir = resolveContainedPath(ragUsersRoot, userId)
  if (userRagDir && fs.existsSync(userRagDir)) {
    fs.rmSync(userRagDir, { recursive: true, force: true })
    removedRagIndexDir = true
  }

  logger.info(LOG_MODULE, "已完成用户全生命周期资产清理", {
    userId,
    ...dbResult,
    removedDraftsDir,
    removedRagIndexDir,
  })

  return {
    ...dbResult,
    removedDraftsDir,
    removedRagIndexDir,
  }
}

export function exportUserAssets(userId: string): UserAssetBundle {
  if (!isSafeUserId(userId)) {
    throw new Error("无效的用户 ID")
  }

  const articles: ExportedArticleItem[] = []
  const userDraftsDir = resolveContainedPath(DRAFTS_DIR, userId)
  if (userDraftsDir && fs.existsSync(userDraftsDir)) {
    const entries = fs.readdirSync(userDraftsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && SAFE_ARTICLE_DIR_RE.test(entry.name))
      .sort((a, b) => b.name.localeCompare(a.name))

    for (const entry of entries) {
      const dirPath = path.join(userDraftsDir, entry.name)
      const title = safeReadUtf8(path.join(dirPath, "title.txt")).trim()
      const task = safeReadUtf8(path.join(dirPath, "prompt", "task.md"))
      const article = safeReadUtf8(path.join(dirPath, "raw", "article_raw.md"))
      const xiaohongshu = safeReadUtf8(path.join(dirPath, "raw", "article_xiaohongshu.md"))
      if (!title && !task && !article && !xiaohongshu) continue
      articles.push({
        dirName: entry.name,
        title,
        task,
        article,
        xiaohongshu,
      })
    }
  }

  const customTemplates: ExportedStyleTemplate[] = listTemplates(userId)
    .filter((tpl) => !tpl.isBuiltin)
    .map((tpl) => ({
      id: tpl.id,
      name: tpl.name,
      description: tpl.description || "",
      accentColor: tpl.accentColor || "#0F7B6C",
      css: tpl.css || "",
    }))

  const writingProfile = normalizeCreatorWritingProfile(
    getSetting(`creator_writing_profile:${userId}`),
  ) as unknown as Record<string, unknown>

  const rawMemory = getSetting(`global_memory:${userId}`)
  const globalMemory = typeof rawMemory === "string" ? rawMemory : ""

  const rawRadar = getSetting(`topic_radar_sources:${userId}`)
  const radarSources = Array.isArray(rawRadar) ? rawRadar : []

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    articles,
    customTemplates,
    writingProfile,
    globalMemory,
    radarSources,
  }
}

export function importUserAssets(
  userId: string,
  payload: unknown,
  options: { overwriteExisting?: boolean } = {},
): UserAssetImportResult {
  if (!isSafeUserId(userId)) {
    throw new Error("无效的用户 ID")
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("导入数据必须是有效的 JSON 资产包对象")
  }
  const bundle = payload as Partial<UserAssetBundle>
  if (bundle.schemaVersion !== 1) {
    throw new Error("不支持的资产包版本（仅支持 schemaVersion: 1）")
  }

  const overwrite = Boolean(options.overwriteExisting)
  let articlesImported = 0
  let articlesSkipped = 0
  let templatesImported = 0
  let templatesSkipped = 0
  let writingProfileUpdated = false
  let globalMemoryUpdated = false
  let radarSourcesUpdated = false

  // 1. 导入文章草稿与正文
  if (Array.isArray(bundle.articles)) {
    const userDraftsDir = resolveContainedPath(DRAFTS_DIR, userId)
    if (!userDraftsDir) throw new Error("用户草稿路径非法")
    if (!fs.existsSync(userDraftsDir)) fs.mkdirSync(userDraftsDir, { recursive: true })

    for (const item of bundle.articles.slice(0, MAX_IMPORT_ARTICLES)) {
      if (!item || typeof item !== "object") continue
      const dirName = typeof item.dirName === "string" ? item.dirName.trim() : ""
      if (!SAFE_ARTICLE_DIR_RE.test(dirName)) {
        articlesSkipped += 1
        continue
      }
      const articleDir = resolveContainedPath(userDraftsDir, dirName)
      if (!articleDir) {
        articlesSkipped += 1
        continue
      }
      if (fs.existsSync(articleDir) && !overwrite) {
        articlesSkipped += 1
        continue
      }
      const title = typeof item.title === "string" ? item.title.slice(0, 500) : ""
      const task = typeof item.task === "string" ? item.task.slice(0, MAX_TEXT_FIELD_CHARS) : ""
      const article = typeof item.article === "string" ? item.article.slice(0, MAX_TEXT_FIELD_CHARS) : ""
      const xiaohongshu = typeof item.xiaohongshu === "string" ? item.xiaohongshu.slice(0, MAX_TEXT_FIELD_CHARS) : ""
      if (!title && !task && !article && !xiaohongshu) {
        articlesSkipped += 1
        continue
      }

      fs.mkdirSync(path.join(articleDir, "prompt"), { recursive: true })
      fs.mkdirSync(path.join(articleDir, "raw"), { recursive: true })
      if (title) fs.writeFileSync(path.join(articleDir, "title.txt"), title, "utf-8")
      if (task) fs.writeFileSync(path.join(articleDir, "prompt", "task.md"), task, "utf-8")
      if (article) fs.writeFileSync(path.join(articleDir, "raw", "article_raw.md"), article, "utf-8")
      if (xiaohongshu) fs.writeFileSync(path.join(articleDir, "raw", "article_xiaohongshu.md"), xiaohongshu, "utf-8")
      articlesImported += 1
    }
  }

  // 2. 导入自定义样式（始终以当前 userId 为归属，防止覆盖内置样式或他人样式）
  if (Array.isArray(bundle.customTemplates)) {
    const existingIds = new Set(listTemplates(userId).map((t) => t.id))
    const builtinIds = new Set(listTemplates(userId).filter((t) => t.isBuiltin).map((t) => t.id))
    for (const tpl of bundle.customTemplates.slice(0, MAX_IMPORT_TEMPLATES)) {
      if (!tpl || typeof tpl !== "object") continue
      const rawId = typeof tpl.id === "string" ? tpl.id.trim() : ""
      const name = typeof tpl.name === "string" ? tpl.name.trim().slice(0, 80) : ""
      const css = typeof tpl.css === "string" ? tpl.css.slice(0, 200_000) : ""
      if (!name || !css) {
        templatesSkipped += 1
        continue
      }
      // 给导入样式加用户隔离安全 ID，避免与内置样式或其他用户同 ID 冲突
      let safeId = rawId && /^[a-zA-Z0-9_-]{2,64}$/.test(rawId) && !builtinIds.has(rawId)
        ? rawId
        : `imported-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      // 如果 safeId 在全局被别人占用，改用带当前用户前缀的确定性 ID
      if (!existingIds.has(safeId)) {
        const allUserIds = new Set(listTemplates().map((t) => t.id))
        if (allUserIds.has(safeId)) {
          safeId = `${safeId}-${userId.slice(0, 6)}`
        }
      }
      if (existingIds.has(safeId) && !overwrite) {
        templatesSkipped += 1
        continue
      }
      upsertTemplate({
        id: safeId,
        name,
        description: typeof tpl.description === "string" ? tpl.description.slice(0, 300) : "",
        accentColor: typeof tpl.accentColor === "string" ? tpl.accentColor.slice(0, 32) : "#0F7B6C",
        css,
        isBuiltin: false,
        userId,
      })
      existingIds.add(safeId)
      templatesImported += 1
    }
  }

  // 3. 导入写作档案
  if (bundle.writingProfile && typeof bundle.writingProfile === "object" && !Array.isArray(bundle.writingProfile)) {
    const normalized = normalizeCreatorWritingProfile(bundle.writingProfile)
    setSetting(`creator_writing_profile:${userId}`, normalized)
    writingProfileUpdated = true
  }

  // 4. 导入永久记忆（字符串，最多 100,000 字）
  if (typeof bundle.globalMemory === "string" && bundle.globalMemory.trim()) {
    setSetting(`global_memory:${userId}`, bundle.globalMemory.slice(0, 100_000))
    globalMemoryUpdated = true
  }

  // 5. 导入选题雷达关注源
  if (Array.isArray(bundle.radarSources)) {
    setSetting(`topic_radar_sources:${userId}`, bundle.radarSources.slice(0, 20))
    radarSourcesUpdated = true
  }

  logger.info(LOG_MODULE, "完成用户个人资产导入", {
    userId,
    articlesImported,
    articlesSkipped,
    templatesImported,
    templatesSkipped,
    writingProfileUpdated,
    globalMemoryUpdated,
    radarSourcesUpdated,
  })

  return {
    articlesImported,
    articlesSkipped,
    templatesImported,
    templatesSkipped,
    writingProfileUpdated,
    globalMemoryUpdated,
    radarSourcesUpdated,
  }
}
