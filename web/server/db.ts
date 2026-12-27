/**
 * SQLite 数据库模块（better-sqlite3）
 * 替代 .cache/*.json 文件存储
 */
import Database from "better-sqlite3"
import bcrypt from "bcryptjs"
import fs from "fs"
import path from "path"
import { DATA_DIR, LEGACY_DATA_DIR } from "./config.ts"
import { aiPreferences } from "../shared/aiPreferences.ts"
import { LEGACY_DEEPSEEK_KEY_PREFIX, isPrivateDeepSeekKey } from "./deepseekCredentials.ts"
import type {
  DbUserRow, DbCoverCacheRow, DbCoverHistoryRow, DbImageRow,
  DbPublishRow, DbAnalysisRow, DbTemplateRow, DbPromptRow,
  DbPromptVersionRow, DbTokenUsageRow, DbCronJobRow, DbCronLogRow,
  DbArticleScoreRow,
  CoverCache, CoverHistoryItem, ImageItem, StyleTemplate,
  Prompt, PromptVersion, AnalysisResult,
  ArticleScore, CronJob, CronLog,
} from "./types.ts"

// ── 初始化 ────────────────────────────────────────────────────────────────────

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })

// ── 向后兼容：自动迁移旧 .cache/ 目录下的数据到 data/ ─────────────────────

/**
 * 旧 Docker 示例将宿主机 ./data 挂载到 /app/.cache。首次升级到 /app/data
 * 时，仅在目标目录尚未初始化 app.db 的情况下复制整个旧数据目录，避免覆盖
 * 已运行的新版本数据。复制内容包括 SQLite/WAL、RAG 索引、上传文件和调试工件。
 */
function migrateFromLegacyCache(): void {
  if (!LEGACY_DATA_DIR) return

  const legacyCacheDir = path.resolve(LEGACY_DATA_DIR)
  const newDbPath = path.join(DATA_DIR, "app.db")

  if (
    legacyCacheDir === path.resolve(DATA_DIR)
    || !fs.existsSync(path.join(legacyCacheDir, "app.db"))
    || fs.existsSync(newDbPath)
  ) return

  fs.cpSync(legacyCacheDir, DATA_DIR, {
    recursive: true,
    force: false,
    errorOnExist: false,
  })
  console.log(`[DB] 已从旧数据目录迁移：${legacyCacheDir} → ${DATA_DIR}`)
}

migrateFromLegacyCache()

const DB_PATH = path.join(DATA_DIR, "app.db")
export const db = new Database(DB_PATH)
// 缓存已编译的 SQLite Statement：既降低重复编译开销，也避免 Node 24 V8 弱回调析构临时 Statement 句柄触发崩溃
const _preparedStmtCache = new Map<string, ReturnType<Database.Database["prepare"]>>()
const _rawPrepare = db.prepare.bind(db)
const _rawClose = db.close.bind(db)
db.prepare = ((source: string) => {
  const cached = _preparedStmtCache.get(source)
  if (cached) return cached
  const stmt = _rawPrepare(source)
  if (_preparedStmtCache.size < 512) _preparedStmtCache.set(source, stmt)
  return stmt
}) as typeof db.prepare
db.close = (() => {
  const closed = _rawClose()
  _preparedStmtCache.clear()
  return closed
}) as typeof db.close
const GLOBAL_MEMORY_KEY = "global_memory"
const USER_GLOBAL_MEMORY_PREFIX = `${GLOBAL_MEMORY_KEY}:`

// 这些设置不读取返回值。pragma() 会绕过上面的语句缓存，在 Node 24 回收临时句柄时可能触发原生崩溃。
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;")

// ── 建表 ──────────────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id                 TEXT PRIMARY KEY,
    username           TEXT NOT NULL UNIQUE,
    email              TEXT,
    password_hash      TEXT NOT NULL,
    role               TEXT NOT NULL DEFAULT 'user',
    disabled           INTEGER NOT NULL DEFAULT 0,
    token_version      INTEGER NOT NULL DEFAULT 0,
    article_quota      INTEGER NOT NULL DEFAULT 5,
    article_quota_used INTEGER NOT NULL DEFAULT 0,
    last_active_at     TEXT,
    created_at         TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS email_verification_codes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    email      TEXT NOT NULL,
    purpose    TEXT NOT NULL,
    code_hash  TEXT NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0,
    used       INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cover_cache (
    cache_key   TEXT PRIMARY KEY,
    image_url   TEXT NOT NULL,
    metadata    TEXT NOT NULL,
    cached_at   TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cover_history (
    id          TEXT PRIMARY KEY,
    user_id     TEXT,
    title       TEXT NOT NULL,
    style       TEXT,
    color       TEXT,
    provider    TEXT,
    image_url   TEXT NOT NULL,
    cache_key   TEXT,
    created_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS image_library (
    id          TEXT PRIMARY KEY,
    user_id     TEXT,
    title       TEXT NOT NULL,
    category    TEXT,
    tags        TEXT NOT NULL DEFAULT '[]',
    provider    TEXT,
    image_url   TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS uploaded_images (
    id          TEXT PRIMARY KEY,
    filename    TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type   TEXT NOT NULL DEFAULT 'image/png',
    size        INTEGER NOT NULL DEFAULT 0,
    article_id  TEXT,
    created_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS publish_history (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    content     TEXT,
    cover_image TEXT,
    status      TEXT NOT NULL DEFAULT 'draft',
    created_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS xiaohongshu_publish_records (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL,
    title           TEXT NOT NULL,
    content         TEXT NOT NULL,
    content_type    TEXT NOT NULL DEFAULT 'image_note',
    image_count     INTEGER NOT NULL DEFAULT 0,
    status          TEXT NOT NULL,
    note_url        TEXT,
    error_message   TEXT,
    created_at      TEXT NOT NULL,
    published_at    TEXT
  );

  CREATE TABLE IF NOT EXISTS analyses (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         TEXT,
    article_id      TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    scores          TEXT NOT NULL,
    strengths       TEXT NOT NULL,
    issues          TEXT NOT NULL,
    style_match     TEXT NOT NULL,
    top_suggestion  TEXT,
    rag_count       INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS style_templates (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    description  TEXT,
    accent_color TEXT,
    css          TEXT NOT NULL,
    is_builtin   INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL DEFAULT 0,
    updated_at   INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS radar_library (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    pitch TEXT NOT NULL,
    research TEXT,
    state TEXT NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','saved','ignored','seen')),
    created_at INTEGER NOT NULL,
    changed_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, id)
  );
  CREATE INDEX IF NOT EXISTS radar_library_view ON radar_library(user_id, state, changed_at DESC);

  CREATE TABLE IF NOT EXISTS settings (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS prompts (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    category     TEXT NOT NULL,
    description  TEXT,
    content      TEXT NOT NULL,
    version      INTEGER NOT NULL DEFAULT 1,
    tags         TEXT NOT NULL DEFAULT '[]',
    is_builtin   INTEGER NOT NULL DEFAULT 0,
    usage_count  INTEGER NOT NULL DEFAULT 0,
    replaces_id  TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS prompt_versions (
    id           TEXT PRIMARY KEY,
    prompt_id    TEXT NOT NULL,
    version      INTEGER NOT NULL,
    content      TEXT NOT NULL,
    change_note  TEXT,
    created_at   TEXT NOT NULL,
    FOREIGN KEY (prompt_id) REFERENCES prompts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS token_usage (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    article_id     TEXT,
    user_id        TEXT,
    operation      TEXT NOT NULL,
    model          TEXT NOT NULL,
    input_tokens   INTEGER NOT NULL DEFAULT 0,
    output_tokens  INTEGER NOT NULL DEFAULT 0,
    total_tokens   INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cron_jobs (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL,
    name            TEXT NOT NULL,
    cron_expr       TEXT NOT NULL,
    enabled         INTEGER NOT NULL DEFAULT 1,
    topic           TEXT,
    style_prompt    TEXT,
    cover_prompt    TEXT,
    ai_config       TEXT NOT NULL DEFAULT '{}',
    wx_app_id       TEXT,
    wx_app_secret   TEXT,
    last_run_at     TEXT,
    next_run_at     TEXT,
    run_count       INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS article_scores (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     TEXT NOT NULL,
    article_id  TEXT NOT NULL,
    title       TEXT NOT NULL DEFAULT '',
    platform    TEXT NOT NULL DEFAULT 'wechat',
    views       INTEGER,
    shares      INTEGER,
    likes       INTEGER,
    comments    INTEGER,
    composite   REAL,
    note        TEXT,
    scored_at   TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    UNIQUE(user_id, article_id, platform)
  );

  CREATE TABLE IF NOT EXISTS cron_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id          TEXT NOT NULL,
    user_id         TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'running',
    topic           TEXT,
    article_title   TEXT,
    article_id      TEXT,
    media_id        TEXT,
    steps           TEXT NOT NULL DEFAULT '[]',
    error_msg       TEXT,
    started_at      TEXT NOT NULL,
    finished_at     TEXT,
    FOREIGN KEY (job_id) REFERENCES cron_jobs(id) ON DELETE CASCADE
  );
`)

// ── 创建索引 ──────────────────────────────────────────────────────────────────

function createIndexes(): void {
  try {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_cover_history_user ON cover_history(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_cover_history_created ON cover_history(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_image_library_user ON image_library(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_image_library_tags ON image_library(tags);
      CREATE INDEX IF NOT EXISTS idx_uploaded_images_article ON uploaded_images(article_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_analyses_user_article ON analyses(user_id, article_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_analyses_article ON analyses(article_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_token_usage_user ON token_usage(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_token_usage_article ON token_usage(article_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_prompts_category ON prompts(category);
      CREATE INDEX IF NOT EXISTS idx_prompts_tags ON prompts(tags);
      CREATE INDEX IF NOT EXISTS idx_prompt_versions_prompt ON prompt_versions(prompt_id, version DESC);
      CREATE INDEX IF NOT EXISTS idx_cron_jobs_user ON cron_jobs(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_cron_logs_job ON cron_logs(job_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_cron_logs_user ON cron_logs(user_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_article_scores_user ON article_scores(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_article_scores_article ON article_scores(user_id, article_id);
      CREATE INDEX IF NOT EXISTS idx_xiaohongshu_publish_records_user ON xiaohongshu_publish_records(user_id, created_at DESC);
    `)
  } catch (e: unknown) {
    console.warn("[DB] 创建索引失败:", (e as Error).message)
  }
}

// ── 迁移旧 JSON 文件数据 ─────────────────────────────────────────────────────

function addMissingColumns(): void {
  try {
    const usersInfo = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>
    if (!usersInfo.some((col) => col.name === "token_version")) {
      db.exec("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0")
      console.log("[DB] 添加 users.token_version 列")
    }
    if (!usersInfo.some((col) => col.name === "article_quota")) {
      db.exec("ALTER TABLE users ADD COLUMN article_quota INTEGER NOT NULL DEFAULT 5")
      console.log("[DB] 添加 users.article_quota 列")
    }
    if (!usersInfo.some((col) => col.name === "article_quota_used")) {
      db.exec("ALTER TABLE users ADD COLUMN article_quota_used INTEGER NOT NULL DEFAULT 0")
      console.log("[DB] 添加 users.article_quota_used 列")
    }
    if (!usersInfo.some((col) => col.name === "last_active_at")) {
      db.exec("ALTER TABLE users ADD COLUMN last_active_at TEXT")
      console.log("[DB] 添加 users.last_active_at 列")
    }
    if (!usersInfo.some((col) => col.name === "email")) {
      db.exec("ALTER TABLE users ADD COLUMN email TEXT")
      console.log("[DB] 添加 users.email 列")
    }
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(email) WHERE email IS NOT NULL")
    db.exec("CREATE INDEX IF NOT EXISTS idx_email_codes_lookup ON email_verification_codes(email, purpose, created_at DESC)")

    const coverHistoryInfo = db.prepare("PRAGMA table_info(cover_history)").all() as Array<{ name: string }>
    if (!coverHistoryInfo.some((col) => col.name === "user_id")) {
      db.exec("ALTER TABLE cover_history ADD COLUMN user_id TEXT")
      console.log("[DB] 添加 cover_history.user_id 列")
    }

    const imageLibraryInfo = db.prepare("PRAGMA table_info(image_library)").all() as Array<{ name: string }>
    if (!imageLibraryInfo.some((col) => col.name === "user_id")) {
      db.exec("ALTER TABLE image_library ADD COLUMN user_id TEXT")
      console.log("[DB] 添加 image_library.user_id 列")
    }

    const analysesInfo = db.prepare("PRAGMA table_info(analyses)").all() as Array<{ name: string }>
    if (!analysesInfo.some((col) => col.name === "user_id")) {
      db.exec("ALTER TABLE analyses ADD COLUMN user_id TEXT")
      console.log("[DB] 添加 analyses.user_id 列")
    }

    const promptsInfo = db.prepare("PRAGMA table_info(prompts)").all() as Array<{ name: string }>
    if (!promptsInfo.some((col) => col.name === "replaces_id")) {
      db.exec("ALTER TABLE prompts ADD COLUMN replaces_id TEXT")
      console.log("[DB] 添加 prompts.replaces_id 列")
    }

    const scoresInfo = db.prepare("PRAGMA table_info(article_scores)").all() as Array<{ name: string }>
    if (scoresInfo.length > 0 && !scoresInfo.some((col) => col.name === "comments")) {
      db.exec("ALTER TABLE article_scores ADD COLUMN comments INTEGER")
      console.log("[DB] 添加 article_scores.comments 列")
    }

    const xiaohongshuPublishInfo = db.prepare("PRAGMA table_info(xiaohongshu_publish_records)").all() as Array<{ name: string }>
    if (xiaohongshuPublishInfo.length > 0 && !xiaohongshuPublishInfo.some((col) => col.name === "content_type")) {
      db.exec("ALTER TABLE xiaohongshu_publish_records ADD COLUMN content_type TEXT NOT NULL DEFAULT 'image_note'")
      console.log("[DB] 添加 xiaohongshu_publish_records.content_type 列")
    }

    const templatesInfo = db.prepare("PRAGMA table_info(style_templates)").all() as Array<{ name: string }>
    if (templatesInfo.length > 0 && !templatesInfo.some((col) => col.name === "user_id")) {
      db.exec("ALTER TABLE style_templates ADD COLUMN user_id TEXT")
      console.log("[DB] 添加 style_templates.user_id 列")
    }
  } catch (e: unknown) {
    console.warn("[DB] 添加缺失列失败:", (e as Error).message)
  }
}

interface LegacyCoverHistory {
  id: string
  title?: string
  style?: string
  color?: string
  provider?: string
  imageUrl?: string
  cacheKey?: string
  createdAt?: string
}

interface LegacyImage {
  id: string
  title?: string
  category?: string
  tags?: string[]
  provider?: string
  imageUrl?: string
  createdAt?: string
  updatedAt?: string
}

interface LegacyPublish {
  id: string
  title?: string
  status?: string
  createdAt?: string
}

interface LegacyCoverCache {
  imageUrl?: string
  metadata?: Record<string, unknown>
  cachedAt?: string
}

function migrateIfNeeded(): void {
  const legacyFiles = {
    cover_history: path.join(DATA_DIR, "cover_history.json"),
    images: path.join(DATA_DIR, "images_metadata.json"),
    publish: path.join(DATA_DIR, "publish_history.json"),
  }

  // cover_history
  if (fs.existsSync(legacyFiles.cover_history)) {
    const count = (db.prepare("SELECT COUNT(*) as c FROM cover_history").get() as { c: number }).c
    if (count === 0) {
      try {
        const history: LegacyCoverHistory[] = JSON.parse(fs.readFileSync(legacyFiles.cover_history, "utf-8"))
        const ins = db.prepare(`
          INSERT OR IGNORE INTO cover_history (id, title, style, color, provider, image_url, cache_key, created_at)
          VALUES (@id, @title, @style, @color, @provider, @image_url, @cache_key, @created_at)
        `)
        const many = db.transaction((rows: LegacyCoverHistory[]) => rows.forEach((r) => ins.run({
          id: r.id,
          title: r.title || "",
          style: r.style || "",
          color: r.color || "",
          provider: r.provider || "",
          image_url: r.imageUrl || "",
          cache_key: r.cacheKey || "",
          created_at: r.createdAt || new Date().toISOString(),
        })))
        many(history)
        console.log(`[DB] 迁移 cover_history：${history.length} 条`)
      } catch (e: unknown) {
        console.warn("[DB] cover_history 迁移失败:", (e as Error).message)
      }
    }
  }

  // images_metadata.json
  if (fs.existsSync(legacyFiles.images)) {
    const count = (db.prepare("SELECT COUNT(*) as c FROM image_library").get() as { c: number }).c
    if (count === 0) {
      try {
        const images: LegacyImage[] = JSON.parse(fs.readFileSync(legacyFiles.images, "utf-8"))
        const ins = db.prepare(`
          INSERT OR IGNORE INTO image_library (id, title, category, tags, provider, image_url, created_at, updated_at)
          VALUES (@id, @title, @category, @tags, @provider, @image_url, @created_at, @updated_at)
        `)
        const many = db.transaction((rows: LegacyImage[]) => rows.forEach((r) => ins.run({
          id: r.id,
          title: r.title || "",
          category: r.category || "",
          tags: JSON.stringify(Array.isArray(r.tags) ? r.tags : []),
          provider: r.provider || "",
          image_url: r.imageUrl || "",
          created_at: r.createdAt || new Date().toISOString(),
          updated_at: r.updatedAt || new Date().toISOString(),
        })))
        many(images)
        console.log(`[DB] 迁移 image_library：${images.length} 条`)
      } catch (e: unknown) {
        console.warn("[DB] image_library 迁移失败:", (e as Error).message)
      }
    }
  }

  // publish_history.json
  if (fs.existsSync(legacyFiles.publish)) {
    const count = (db.prepare("SELECT COUNT(*) as c FROM publish_history").get() as { c: number }).c
    if (count === 0) {
      try {
        const history: LegacyPublish[] = JSON.parse(fs.readFileSync(legacyFiles.publish, "utf-8"))
        const ins = db.prepare(`
          INSERT OR IGNORE INTO publish_history (id, title, status, created_at)
          VALUES (@id, @title, @status, @created_at)
        `)
        const many = db.transaction((rows: LegacyPublish[]) => rows.forEach((r) => ins.run({
          id: r.id,
          title: r.title || "",
          status: r.status || "draft",
          created_at: r.createdAt || new Date().toISOString(),
        })))
        many(history)
        console.log(`[DB] 迁移 publish_history：${history.length} 条`)
      } catch (e: unknown) {
        console.warn("[DB] publish_history 迁移失败:", (e as Error).message)
      }
    }
  }

  // cover_cache
  const coversDir = path.join(DATA_DIR, "covers")
  if (fs.existsSync(coversDir)) {
    const count = (db.prepare("SELECT COUNT(*) as c FROM cover_cache").get() as { c: number }).c
    if (count === 0) {
      try {
        const files = fs.readdirSync(coversDir).filter((f) => f.endsWith(".json"))
        const ins = db.prepare(`
          INSERT OR IGNORE INTO cover_cache (cache_key, image_url, metadata, cached_at)
          VALUES (@cache_key, @image_url, @metadata, @cached_at)
        `)
        const many = db.transaction((items: Array<{ cache_key: string; image_url: string; metadata: string; cached_at: string }>) => items.forEach((i) => ins.run(i)))
        const items: Array<{ cache_key: string; image_url: string; metadata: string; cached_at: string }> = []
        for (const f of files) {
          try {
            const data: LegacyCoverCache = JSON.parse(fs.readFileSync(path.join(coversDir, f), "utf-8"))
            items.push({
              cache_key: f.replace(".json", ""),
              image_url: data.imageUrl || "",
              metadata: JSON.stringify(data.metadata || {}),
              cached_at: data.cachedAt || new Date().toISOString(),
            })
          } catch { /* skip */ }
        }
        many(items)
        console.log(`[DB] 迁移 cover_cache：${items.length} 条`)
      } catch (e: unknown) {
        console.warn("[DB] cover_cache 迁移失败:", (e as Error).message)
      }
    }
  }
}

addMissingColumns()
createIndexes()
migrateIfNeeded()

// 迁移旧版本写入的模型凭据，保留其他设置与任务内容。重复启动不会重写未修改的记录。
export function migrateBrowserOnlyAIKeys(): void {
  let changed = false
  db.transaction(() => {
    changed = db.prepare("DELETE FROM settings WHERE substr(key, 1, ?) = ?")
      .run(LEGACY_DEEPSEEK_KEY_PREFIX.length, LEGACY_DEEPSEEK_KEY_PREFIX).changes > 0
    const getPreferences = (raw: string) => {
      try { return JSON.stringify(aiPreferences(JSON.parse(raw))) } catch { return "{}" }
    }
    const settings = db.prepare("SELECT value FROM settings WHERE key = 'ai-config'").get() as { value: string } | undefined
    if (settings) {
      const clean = getPreferences(settings.value)
      if (clean !== settings.value) {
        db.prepare("UPDATE settings SET value = ? WHERE key = 'ai-config'").run(clean)
        changed = true
      }
    }
    const jobs = db.prepare("SELECT id, ai_config FROM cron_jobs").all() as Array<{ id: string; ai_config: string }>
    const updateJob = db.prepare("UPDATE cron_jobs SET ai_config = ? WHERE id = ?")
    for (const job of jobs) {
      const clean = getPreferences(job.ai_config)
      if (clean !== job.ai_config) {
        updateJob.run(clean, job.id)
        changed = true
      }
    }
  })()
  if (changed) db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
}

migrateBrowserOnlyAIKeys()

// ── 初始化 admin 账号 ─────────────────────────────────────────────────────────

function seedAdminUser(): void {
  const existing = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get() as { id: string } | undefined
  if (existing) return

  const hash = bcrypt.hashSync("admin123", 10)
  db.prepare(`
    INSERT OR IGNORE INTO users (id, username, password_hash, role, disabled, created_at)
    VALUES (?, ?, ?, 'admin', 0, ?)
  `).run("admin", "admin", hash, new Date().toISOString())
  console.log("[DB] 已创建默认管理员账号 admin / admin123，请登录后立即修改密码")
}

seedAdminUser()

function migrateLegacyGlobalMemory(): void {
  const legacy = db.prepare("SELECT value, updated_at FROM settings WHERE key = ?").get(GLOBAL_MEMORY_KEY) as { value: string; updated_at: string } | undefined
  if (!legacy) return
  const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1").get() as { id: string } | undefined
  if (!admin) return
  db.prepare(`
    INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)
  `).run(`${USER_GLOBAL_MEMORY_PREFIX}${admin.id}`, legacy.value, legacy.updated_at)
}

migrateLegacyGlobalMemory()

// ── Users API ─────────────────────────────────────────────────────────────────

export function findUserByUsername(username: string): DbUserRow | null {
  return (db.prepare("SELECT * FROM users WHERE username = ?").get(username) as DbUserRow) || null
}

export function findUserByEmail(email: string): DbUserRow | null {
  const normalized = email.trim().toLowerCase()
  if (!normalized) return null
  return (db.prepare("SELECT * FROM users WHERE lower(email) = ?").get(normalized) as DbUserRow) || null
}

export function findUserById(id: string): DbUserRow | null {
  return (db.prepare("SELECT id, username, email, role, disabled, token_version, article_quota, article_quota_used, last_active_at, created_at FROM users WHERE id = ?").get(id) as DbUserRow) || null
}

export function createUser(id: string, username: string, passwordHash: string, role = "user", initialQuota = 5, email?: string | null): void {
  const quota = role === "admin" ? -1 : Math.max(0, Math.round(initialQuota))
  const now = new Date().toISOString()
  const normalizedEmail = typeof email === "string" && email.trim() ? email.trim().toLowerCase() : null
  db.prepare(`
    INSERT INTO users (id, username, email, password_hash, role, disabled, article_quota, article_quota_used, last_active_at, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, 0, ?, ?)
  `).run(id, username, normalizedEmail, passwordHash, role, quota, now, now)
}

export function updateUserEmail(userId: string, email: string | null): void {
  const normalized = typeof email === "string" && email.trim() ? email.trim().toLowerCase() : null
  db.prepare("UPDATE users SET email = ? WHERE id = ?").run(normalized, userId)
}

export function listUsers(): DbUserRow[] {
  return db.prepare("SELECT id, username, email, role, disabled, token_version, article_quota, article_quota_used, last_active_at, created_at FROM users ORDER BY created_at ASC").all() as DbUserRow[]
}

export interface EmailVerificationCodeRow {
  id: number
  email: string
  purpose: string
  code_hash: string
  attempts: number
  used: number
  expires_at: string
  created_at: string
}

export function createEmailVerificationCode(email: string, purpose: string, codeHash: string, expiresAt: string): void {
  const normalized = email.trim().toLowerCase()
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO email_verification_codes (email, purpose, code_hash, attempts, used, expires_at, created_at)
    VALUES (?, ?, ?, 0, 0, ?, ?)
  `).run(normalized, purpose, codeHash, expiresAt, now)
}

export function getLatestEmailVerificationCode(email: string, purpose: string): EmailVerificationCodeRow | null {
  const normalized = email.trim().toLowerCase()
  return (db.prepare(`
    SELECT * FROM email_verification_codes
    WHERE email = ? AND purpose = ?
    ORDER BY id DESC LIMIT 1
  `).get(normalized, purpose) as EmailVerificationCodeRow) || null
}

export function incrementEmailVerificationAttempts(id: number): void {
  db.prepare("UPDATE email_verification_codes SET attempts = attempts + 1 WHERE id = ?").run(id)
}

export function markEmailVerificationCodeUsed(id: number): void {
  db.prepare("UPDATE email_verification_codes SET used = 1 WHERE id = ?").run(id)
}

export function countRecentEmailVerificationCodes(email: string, sinceIso: string): number {
  const normalized = email.trim().toLowerCase()
  const row = db.prepare(`
    SELECT COUNT(*) AS cnt FROM email_verification_codes
    WHERE email = ? AND created_at >= ?
  `).get(normalized, sinceIso) as { cnt: number } | undefined
  return row?.cnt ?? 0
}

const _lastActivityTouchMs = new Map<string, number>()
const ACTIVITY_TOUCH_THROTTLE_MS = 10 * 60 * 1000
const DEFAULT_SCHEDULER_INACTIVE_DAYS = Math.max(
  1,
  Number.parseInt(process.env.SCHEDULER_INACTIVE_DAYS || "14", 10) || 14,
)

export function touchUserActivity(userId: string, nowIso?: string, force = false): void {
  if (!userId) return
  const nowMs = nowIso ? Date.parse(nowIso) : Date.now()
  if (!force) {
    const prev = _lastActivityTouchMs.get(userId) || 0
    if (Number.isFinite(nowMs) && nowMs - prev < ACTIVITY_TOUCH_THROTTLE_MS) return
  }
  const iso = nowIso || new Date().toISOString()
  _lastActivityTouchMs.set(userId, Number.isFinite(nowMs) ? nowMs : Date.now())
  db.prepare("UPDATE users SET last_active_at = ? WHERE id = ?").run(iso, userId)
}

export function isUserEligibleForBackgroundTasks(
  userId: string,
  options: { inactiveDays?: number; nowMs?: number } = {},
): { eligible: boolean; reason?: "not_found" | "disabled" | "inactive"; role?: "admin" | "user" } {
  const user = findUserById(userId)
  if (!user) return { eligible: false, reason: "not_found" }
  if (user.disabled) return { eligible: false, reason: "disabled" }
  const inactiveDays = Math.max(1, options.inactiveDays ?? DEFAULT_SCHEDULER_INACTIVE_DAYS)
  const nowMs = options.nowMs ?? Date.now()
  const refIso = user.last_active_at || user.created_at
  const refMs = refIso ? Date.parse(refIso) : NaN
  if (Number.isFinite(refMs) && nowMs - refMs > inactiveDays * 86_400_000) {
    return { eligible: false, reason: "inactive" }
  }
  return {
    eligible: true,
    role: user.role === "admin" ? "admin" : "user",
  }
}

export function getUserQuota(userId: string): { total: number; used: number; remaining: number | null; unlimited: boolean } {
  const row = findUserById(userId)
  if (!row) return { total: 0, used: 0, remaining: 0, unlimited: false }
  const total = typeof row.article_quota === "number" ? row.article_quota : 5
  const used = typeof row.article_quota_used === "number" ? row.article_quota_used : 0
  const unlimited = row.role === "admin" || total < 0
  return {
    total: unlimited ? -1 : total,
    used,
    remaining: unlimited ? null : Math.max(0, total - used),
    unlimited,
  }
}

export function setUserQuota(userId: string, articleQuota: number): void {
  const normalized = articleQuota < 0 ? -1 : Math.min(100_000, Math.round(articleQuota))
  db.prepare("UPDATE users SET article_quota = ? WHERE id = ?").run(normalized, userId)
}

export function hasRemainingArticleQuota(userId: string): boolean {
  const q = getUserQuota(userId)
  return q.unlimited || (q.remaining !== null && q.remaining > 0)
}

export function consumeUserArticleQuota(userId: string): boolean {
  const row = findUserById(userId)
  if (!row) return false
  if (row.role === "admin" || (typeof row.article_quota === "number" && row.article_quota < 0)) {
    db.prepare("UPDATE users SET article_quota_used = article_quota_used + 1 WHERE id = ?").run(userId)
    return true
  }
  const result = db.prepare(
    "UPDATE users SET article_quota_used = article_quota_used + 1 WHERE id = ? AND article_quota_used < article_quota",
  ).run(userId)
  return result.changes > 0
}

export function setUserDisabled(id: string, disabled: boolean): void {
  db.prepare("UPDATE users SET disabled=?, token_version=token_version+1 WHERE id=?").run(disabled ? 1 : 0, id)
}

export function updateUserPassword(id: string, passwordHash: string): void {
  db.prepare("UPDATE users SET password_hash=?, token_version=token_version+1 WHERE id=?").run(passwordHash, id)
}

export function revokeUserTokens(id: string): void {
  db.prepare("UPDATE users SET token_version=token_version+1 WHERE id=?").run(id)
}

export function deleteUser(id: string): void {
  _lastActivityTouchMs.delete(id)
  db.prepare("DELETE FROM users WHERE id=?").run(id)
}

export function purgeUserDatabaseRecords(userId: string): { deletedSettings: number; deletedRows: number } {
  if (!userId || userId.includes("/") || userId.includes("\\") || userId.includes("..")) {
    return { deletedSettings: 0, deletedRows: 0 }
  }
  const suffix = `:${userId}`
  let deletedSettings = 0
  let deletedRows = 0
  const runPurge = db.transaction(() => {
    const tablesWithUserId = [
      "cover_history",
      "image_library",
      "xiaohongshu_publish_records",
      "analyses",
      "token_usage",
      "cron_jobs",
      "article_scores",
      "cron_logs",
    ]
    for (const table of tablesWithUserId) {
      const r = db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId)
      deletedRows += r.changes
    }
    const tplRes = db.prepare("DELETE FROM style_templates WHERE is_builtin = 0 AND user_id = ?").run(userId)
    deletedRows += tplRes.changes

    const allSettings = db.prepare("SELECT key FROM settings").all() as Array<{ key: string }>
    const delSetting = db.prepare("DELETE FROM settings WHERE key = ?")
    for (const row of allSettings) {
      if (row.key.endsWith(suffix)) {
        deletedSettings += delSetting.run(row.key).changes
      }
    }
    _lastActivityTouchMs.delete(userId)
    db.prepare("DELETE FROM users WHERE id = ?").run(userId)
  })
  runPurge()
  return { deletedSettings, deletedRows }
}

// ── 预编译语句 ────────────────────────────────────────────────────────────────

const stmts = {
  insertPrompt: db.prepare(`
    INSERT OR REPLACE INTO prompts (id, name, category, description, content, version, tags, is_builtin, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  listPrompts: db.prepare("SELECT * FROM prompts ORDER BY category, created_at DESC"),
  getPrompt: db.prepare("SELECT * FROM prompts WHERE id = ?"),
  deletePrompt: db.prepare("DELETE FROM prompts WHERE id = ? AND is_builtin = 0"),
  updatePromptContent: db.prepare("UPDATE prompts SET content = ?, version = version + 1, updated_at = ? WHERE id = ?"),
  updatePromptUsage: db.prepare("UPDATE prompts SET usage_count = usage_count + 1 WHERE id = ?"),
  listPromptsByCategory: db.prepare("SELECT * FROM prompts WHERE category = ? ORDER BY created_at DESC"),

  insertPromptVersion: db.prepare(`
    INSERT INTO prompt_versions (id, prompt_id, version, content, change_note, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `),
  listPromptVersions: db.prepare("SELECT * FROM prompt_versions WHERE prompt_id = ? ORDER BY version DESC"),
  getPromptVersion: db.prepare("SELECT * FROM prompt_versions WHERE prompt_id = ? AND version = ?"),

  getCoverCache: db.prepare("SELECT image_url, metadata, cached_at FROM cover_cache WHERE cache_key = ?"),
  setCoverCache: db.prepare(`
    INSERT OR REPLACE INTO cover_cache (cache_key, image_url, metadata, cached_at)
    VALUES (?, ?, ?, ?)
  `),
  countCoverCache: db.prepare("SELECT COUNT(*) as c FROM cover_cache"),

  insertCoverHistory: db.prepare(`
    INSERT INTO cover_history (id, title, style, color, provider, image_url, cache_key, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `),
  listCoverHistory: db.prepare("SELECT * FROM cover_history ORDER BY created_at DESC LIMIT 200"),
  deleteCoverHistory: db.prepare("DELETE FROM cover_history WHERE id = ?"),
  clearCoverHistory: db.prepare("DELETE FROM cover_history"),

  insertImage: db.prepare(`
    INSERT OR REPLACE INTO image_library (id, title, category, tags, provider, image_url, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `),
  listImages: db.prepare("SELECT * FROM image_library ORDER BY created_at DESC"),
  deleteImage: db.prepare("DELETE FROM image_library WHERE id = ?"),
  updateImage: db.prepare(`
    UPDATE image_library SET title=?, category=?, tags=?, updated_at=? WHERE id=?
  `),

  insertPublish: db.prepare(`
    INSERT OR REPLACE INTO publish_history (id, title, content, cover_image, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `),
  listPublish: db.prepare("SELECT id, title, status, created_at FROM publish_history ORDER BY created_at DESC LIMIT 100"),
  deletePublish: db.prepare("DELETE FROM publish_history WHERE id = ?"),
  getPublishById: db.prepare("SELECT * FROM publish_history WHERE id = ?"),

  insertAnalysis: db.prepare(`
    INSERT INTO analyses (article_id, created_at, scores, strengths, issues, style_match, top_suggestion, rag_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `),
  listAnalyses: db.prepare(`
    SELECT id, article_id, created_at, scores, top_suggestion, rag_count
    FROM analyses WHERE article_id = ? ORDER BY created_at DESC LIMIT 20
  `),
  getLatestAnalysis: db.prepare(`
    SELECT * FROM analyses WHERE article_id = ? ORDER BY created_at DESC LIMIT 1
  `),

  insertTemplate: db.prepare(`
    INSERT OR REPLACE INTO style_templates (id, name, description, accent_color, css, is_builtin, created_at, updated_at, user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  listTemplates: db.prepare("SELECT * FROM style_templates ORDER BY is_builtin DESC, created_at ASC"),
  listTemplatesForUser: db.prepare("SELECT * FROM style_templates WHERE is_builtin = 1 OR user_id = ? ORDER BY is_builtin DESC, created_at ASC"),
  deleteTemplate: db.prepare("DELETE FROM style_templates WHERE id = ? AND is_builtin = 0"),
  deleteTemplateForUser: db.prepare("DELETE FROM style_templates WHERE id = ? AND is_builtin = 0 AND user_id = ?"),
  getTemplate: db.prepare("SELECT * FROM style_templates WHERE id = ?"),
  getTemplateForUser: db.prepare("SELECT * FROM style_templates WHERE id = ? AND (is_builtin = 1 OR user_id = ?)"),

  getSetting: db.prepare("SELECT value FROM settings WHERE key = ?"),
  setSetting: db.prepare(`
    INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)
  `),
  getAllSettings: db.prepare("SELECT key, value FROM settings"),
}

// ── 封面缓存 ──────────────────────────────────────────────────────────────────

export function getCoverCache(cacheKey: string): CoverCache | null {
  const row = stmts.getCoverCache.get(cacheKey) as DbCoverCacheRow | undefined
  if (!row) return null
  return { imageUrl: row.image_url, metadata: JSON.parse(row.metadata), cachedAt: row.cached_at }
}

export function setCoverCache(cacheKey: string, imageUrl: string, metadata: Record<string, unknown>): void {
  stmts.setCoverCache.run(cacheKey, imageUrl, JSON.stringify(metadata), new Date().toISOString())
}

export function getCoverCacheCount(): number {
  return (stmts.countCoverCache.get() as { c: number }).c
}

// ── 封面历史 ──────────────────────────────────────────────────────────────────

export function addCoverHistory(title: string, style: string, color: string, provider: string, imageUrl: string, cacheKey: string): CoverHistoryItem {
  const id = Date.now().toString()
  const now = new Date().toISOString()
  stmts.insertCoverHistory.run(id, title, style, color, provider, imageUrl, cacheKey, now)
  return { id, title, style, color, provider, imageUrl, cacheKey, createdAt: now }
}

export function listCoverHistory(): CoverHistoryItem[] {
  return (stmts.listCoverHistory.all() as DbCoverHistoryRow[]).map((r) => ({
    id: r.id, title: r.title, style: r.style, color: r.color,
    provider: r.provider, imageUrl: r.image_url, cacheKey: r.cache_key,
    createdAt: r.created_at,
  }))
}

export function deleteCoverHistory(id: string): void {
  stmts.deleteCoverHistory.run(id)
}

export function clearCoverHistory(): void {
  stmts.clearCoverHistory.run()
}

// ── 图片库 ────────────────────────────────────────────────────────────────────

export function addImageToLibrary(imageUrl: string, title: string, category: string, tags: string[], provider: string): ImageItem {
  const id = Date.now().toString()
  const now = new Date().toISOString()
  const tagsJson = JSON.stringify(Array.isArray(tags) ? tags : [])
  stmts.insertImage.run(id, title, category, tagsJson, provider, imageUrl, now, now)
  return { id, title, category, tags: Array.isArray(tags) ? tags : [], provider, imageUrl, createdAt: now, updatedAt: now }
}

export function listImages({ category, tags }: { category?: string; tags?: string[] } = {}): ImageItem[] {
  let rows = stmts.listImages.all() as DbImageRow[]
  if (category) rows = rows.filter((r) => r.category === category)
  if (tags?.length) rows = rows.filter((r) => {
    const t: string[] = JSON.parse(r.tags || "[]")
    return tags.some((tag) => t.includes(tag))
  })
  return rows.map((r) => ({
    id: r.id, title: r.title, category: r.category,
    tags: JSON.parse(r.tags || "[]") as string[], provider: r.provider,
    imageUrl: r.image_url, createdAt: r.created_at, updatedAt: r.updated_at,
  }))
}

export function deleteImage(id: string): void {
  stmts.deleteImage.run(id)
}

export function updateImage(id: string, { title, category, tags }: { title: string; category: string; tags: string[] }): ImageItem | null {
  stmts.updateImage.run(title, category, JSON.stringify(Array.isArray(tags) ? tags : []), new Date().toISOString(), id)
  const row = db.prepare("SELECT * FROM image_library WHERE id = ?").get(id) as DbImageRow | undefined
  if (!row) return null
  return { id: row.id, title: row.title, category: row.category, tags: JSON.parse(row.tags || "[]") as string[], provider: row.provider, imageUrl: row.image_url, createdAt: row.created_at, updatedAt: row.updated_at }
}

// ── 发布历史 ──────────────────────────────────────────────────────────────────

export function addPublishHistory(title: string, content: string | null, coverImage: string | null) {
  const id = Date.now().toString()
  const now = new Date().toISOString()
  stmts.insertPublish.run(id, title, content || "", coverImage || "", "draft", now)
  return { id, title, content, coverImage, status: "draft", createdAt: now }
}

export function listPublishHistory() {
  return (stmts.listPublish.all() as DbPublishRow[]).map((r) => ({
    id: r.id, title: r.title, status: r.status, createdAt: r.created_at,
  }))
}

export function deletePublishHistory(id: string): void {
  stmts.deletePublish.run(id)
}

export function getPublishById(id: string) {
  const row = stmts.getPublishById.get(id) as DbPublishRow | undefined
  if (!row) return null
  return { id: row.id, title: row.title, content: row.content, coverImage: row.cover_image, status: row.status, createdAt: row.created_at }
}

// ── 小红书发布记录 ────────────────────────────────────────────────────────────

export type XiaohongshuPublishStatus = "publishing" | "published" | "failed"
export type XiaohongshuContentType = "image_note" | "article"

export interface XiaohongshuPublishRecord {
  id: string
  userId: string
  title: string
  content: string
  contentType: XiaohongshuContentType
  imageCount: number
  status: XiaohongshuPublishStatus
  noteUrl: string | null
  errorMessage: string | null
  createdAt: string
  publishedAt: string | null
}

interface DbXiaohongshuPublishRecord {
  id: string
  user_id: string
  title: string
  content: string
  content_type: XiaohongshuContentType
  image_count: number
  status: XiaohongshuPublishStatus
  note_url: string | null
  error_message: string | null
  created_at: string
  published_at: string | null
}

function mapXiaohongshuPublishRecord(row: DbXiaohongshuPublishRecord): XiaohongshuPublishRecord {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    content: row.content,
    contentType: row.content_type,
    imageCount: row.image_count,
    status: row.status,
    noteUrl: row.note_url,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    publishedAt: row.published_at,
  }
}

export function createXiaohongshuPublishRecord(input: {
  id: string
  userId: string
  title: string
  content: string
  contentType: XiaohongshuContentType
  imageCount: number
}): XiaohongshuPublishRecord {
  const createdAt = new Date().toISOString()
  db.prepare(`
    INSERT INTO xiaohongshu_publish_records
      (id, user_id, title, content, content_type, image_count, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'publishing', ?)
  `).run(input.id, input.userId, input.title, input.content, input.contentType, input.imageCount, createdAt)

  return {
    id: input.id,
    userId: input.userId,
    title: input.title,
    content: input.content,
    contentType: input.contentType,
    imageCount: input.imageCount,
    status: "publishing",
    noteUrl: null,
    errorMessage: null,
    createdAt,
    publishedAt: null,
  }
}

export function completeXiaohongshuPublishRecord(id: string, noteUrl: string | null): void {
  db.prepare(`
    UPDATE xiaohongshu_publish_records
    SET status = 'published', note_url = ?, error_message = NULL, published_at = ?
    WHERE id = ?
  `).run(noteUrl, new Date().toISOString(), id)
}

export function failXiaohongshuPublishRecord(id: string, errorMessage: string): void {
  db.prepare(`
    UPDATE xiaohongshu_publish_records
    SET status = 'failed', error_message = ?
    WHERE id = ?
  `).run(errorMessage.slice(0, 1000), id)
}

export function listXiaohongshuPublishRecords(userId: string, limit = 30): XiaohongshuPublishRecord[] {
  const rows = db.prepare(`
    SELECT * FROM xiaohongshu_publish_records
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(userId, limit) as DbXiaohongshuPublishRecord[]

  return rows.map(mapXiaohongshuPublishRecord)
}

// ── 分析结果 ──────────────────────────────────────────────────────────────────

export function saveAnalysis(articleId: string, result: AnalysisResult): void {
  const now = new Date().toISOString()
  stmts.insertAnalysis.run(
    articleId, now,
    JSON.stringify(result.scores || {}),
    JSON.stringify(result.strengths || []),
    JSON.stringify(result.issues || []),
    JSON.stringify(result.styleMatch || {}),
    result.topSuggestion || "",
    result.ragCount || 0,
  )
}

export function getLatestAnalysis(articleId: string): AnalysisResult | null {
  const row = stmts.getLatestAnalysis.get(articleId) as DbAnalysisRow | undefined
  if (!row) return null
  return {
    id: row.id, articleId: row.article_id, createdAt: row.created_at,
    scores: JSON.parse(row.scores),
    strengths: JSON.parse(row.strengths),
    issues: JSON.parse(row.issues),
    styleMatch: JSON.parse(row.style_match),
    topSuggestion: row.top_suggestion || "",
    ragCount: row.rag_count,
  }
}

export function listAnalyses(articleId: string) {
  return (stmts.listAnalyses.all(articleId) as DbAnalysisRow[]).map((r) => ({
    id: r.id, articleId: r.article_id, createdAt: r.created_at,
    scores: JSON.parse(r.scores),
    topSuggestion: r.top_suggestion,
    ragCount: r.rag_count,
  }))
}

// ── CSS 模板 ──────────────────────────────────────────────────────────────────

export function upsertTemplate(t: StyleTemplate & { userId?: string | null }): void {
  stmts.insertTemplate.run(
    t.id, t.name, t.desc || "", t.accentColor || "",
    t.css, t.isBuiltin ? 1 : 0, t.createdAt || Date.now(), t.updatedAt || Date.now(),
    t.isBuiltin ? null : (t.userId ?? null),
  )
}

export function listTemplates(userId?: string): StyleTemplate[] {
  const rows = (userId ? stmts.listTemplatesForUser.all(userId) : stmts.listTemplates.all()) as DbTemplateRow[]
  return rows.map((r) => ({
    id: r.id, name: r.name, desc: r.description || "", accentColor: r.accent_color || "",
    css: r.css, isBuiltin: r.is_builtin === 1, createdAt: r.created_at, updatedAt: r.updated_at,
  }))
}

export function deleteTemplate(id: string, userId?: string): void {
  if (userId) {
    stmts.deleteTemplateForUser.run(id, userId)
  } else {
    stmts.deleteTemplate.run(id)
  }
}

export function getTemplate(id: string, userId?: string): StyleTemplate | null {
  const row = (userId ? stmts.getTemplateForUser.get(id, userId) : stmts.getTemplate.get(id)) as DbTemplateRow | undefined
  if (!row) return null
  return { id: row.id, name: row.name, desc: row.description || "", accentColor: row.accent_color || "", css: row.css, isBuiltin: row.is_builtin === 1, createdAt: row.created_at, updatedAt: row.updated_at }
}

// ── 设置（键值对） ────────────────────────────────────────────────────────────

export function getSetting(key: string): unknown {
  const row = stmts.getSetting.get(key) as { value: string } | undefined
  if (!row) return null
  try { return JSON.parse(row.value) } catch { return row.value }
}

export function setSetting(key: string, value: unknown): void {
  if (isPrivateDeepSeekKey(key)) throw new TypeError("DeepSeek Key 只保存在当前浏览器")
  const safe = key === "ai-config" ? aiPreferences(value) : value
  stmts.setSetting.run(key, JSON.stringify(safe), new Date().toISOString())
}

export function getAllSettings(): Record<string, unknown> {
  const rows = stmts.getAllSettings.all() as Array<{ key: string; value: string }>
  return Object.fromEntries(rows.map((r) => {
    try { return [r.key, JSON.parse(r.value)] } catch { return [r.key, r.value] }
  }))
}

// ── Token 使用统计 ────────────────────────────────────────────────────────────

interface TokenUsageInput {
  articleId?: string
  userId?: string
  operation: string
  model: string
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
}

export function recordTokenUsage({ articleId, userId, operation, model, inputTokens = 0, outputTokens = 0, totalTokens = 0 }: TokenUsageInput): void {
  try {
    db.prepare(`
      INSERT INTO token_usage (article_id, user_id, operation, model, input_tokens, output_tokens, total_tokens, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      articleId || null,
      userId || null,
      operation,
      model,
      inputTokens,
      outputTokens,
      totalTokens || (inputTokens + outputTokens),
      new Date().toISOString(),
    )
  } catch (e: unknown) {
    console.warn("[DB] token_usage 写入失败:", (e as Error).message)
  }
}

interface TokenUsageByOperation {
  operation: string
  model: string
  input_tokens: number
  output_tokens: number
  total_tokens: number
  call_count: number
}

interface TokenUsageByDay {
  day: string
  total_tokens: number
  call_count: number
}

interface TokenUsageTotals {
  input_tokens: number
  output_tokens: number
  total_tokens: number
  call_count: number
  active_days: number
}

export function getTokenUsageSummary(userId: string, days = 30): { byOperation: TokenUsageByOperation[]; byDay: TokenUsageByDay[]; totals: TokenUsageTotals } {
  const byOperation = db.prepare(`
    SELECT operation, model,
           SUM(input_tokens) AS input_tokens,
           SUM(output_tokens) AS output_tokens,
           SUM(total_tokens) AS total_tokens,
           COUNT(*) AS call_count
    FROM token_usage
    WHERE user_id = ?
      AND created_at >= datetime('now', ? || ' days')
    GROUP BY operation, model
    ORDER BY total_tokens DESC
  `).all(userId, `-${days}`) as TokenUsageByOperation[]

  const byDay = db.prepare(`
    SELECT strftime('%Y-%m-%d', created_at) AS day,
           SUM(total_tokens) AS total_tokens,
           COUNT(*) AS call_count
    FROM token_usage
    WHERE user_id = ?
      AND created_at >= datetime('now', ? || ' days')
    GROUP BY day
    ORDER BY day ASC
  `).all(userId, `-${days}`) as TokenUsageByDay[]

  const totals = db.prepare(`
    SELECT SUM(input_tokens) AS input_tokens,
           SUM(output_tokens) AS output_tokens,
           SUM(total_tokens) AS total_tokens,
           COUNT(*) AS call_count,
           COUNT(DISTINCT DATE(created_at)) AS active_days
    FROM token_usage
    WHERE user_id = ?
      AND created_at >= datetime('now', ? || ' days')
  `).get(userId, `-${days}`) as TokenUsageTotals

  return { byOperation, byDay, totals }
}

// ── 上传图片管理 ──────────────────────────────────────────────────────────────

interface UploadImageInput {
  id: string
  filename: string
  originalName: string
  mimeType?: string
  size?: number
  articleId?: string
}

interface UploadImageRow {
  id: string
  filename: string
  original_name: string
  mime_type: string
  size: number
  article_id: string | null
  created_at: string
}

export function addUploadedImage({ id, filename, originalName, mimeType, size, articleId }: UploadImageInput) {
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO uploaded_images (id, filename, original_name, mime_type, size, article_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, filename, originalName, mimeType || "image/png", size || 0, articleId || null, now)
  return { id, filename, originalName, mimeType, size, articleId, createdAt: now }
}

export function listUploadedImages({ articleId }: { articleId?: string } = {}) {
  if (articleId) {
    return (db.prepare("SELECT * FROM uploaded_images WHERE article_id = ? ORDER BY created_at DESC").all(articleId) as UploadImageRow[])
      .map((r) => ({ id: r.id, filename: r.filename, originalName: r.original_name, mimeType: r.mime_type, size: r.size, articleId: r.article_id, createdAt: r.created_at }))
  }
  return (db.prepare("SELECT * FROM uploaded_images ORDER BY created_at DESC LIMIT 200").all() as UploadImageRow[])
    .map((r) => ({ id: r.id, filename: r.filename, originalName: r.original_name, mimeType: r.mime_type, size: r.size, articleId: r.article_id, createdAt: r.created_at }))
}

export function deleteUploadedImage(id: string): string | null {
  const row = db.prepare("SELECT filename FROM uploaded_images WHERE id = ?").get(id) as { filename: string } | undefined
  db.prepare("DELETE FROM uploaded_images WHERE id = ?").run(id)
  return row ? row.filename : null
}

// ── 提示词管理 ────────────────────────────────────────────────────────────────

interface UpsertPromptInput {
  id: string
  name: string
  category: string
  description?: string
  content: string
  tags?: string[]
  isBuiltin?: boolean
}

export function upsertPrompt({ id, name, category, description, content, tags = [], isBuiltin = false }: UpsertPromptInput) {
  const now = new Date().toISOString()
  const tagsJson = JSON.stringify(Array.isArray(tags) ? tags : [])
  stmts.insertPrompt.run(id, name, category, description || "", content, 1, tagsJson, isBuiltin ? 1 : 0, now, now)
  return { id, name, category, description, content, version: 1, tags, isBuiltin, usageCount: 0, createdAt: now, updatedAt: now }
}

function parseTags(raw: string): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return raw.split(",").map((t) => t.trim()).filter(Boolean)
  }
}

export function listPrompts(): Prompt[] {
  return (stmts.listPrompts.all() as DbPromptRow[]).map((r) => ({
    id: r.id, name: r.name, category: r.category, description: r.description || "",
    content: r.content, version: r.version, tags: parseTags(r.tags),
    isBuiltin: r.is_builtin === 1, usageCount: r.usage_count, replacesId: r.replaces_id || null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  }))
}

export function listPromptsByCategory(category: string): Prompt[] {
  return (stmts.listPromptsByCategory.all(category) as DbPromptRow[]).map((r) => ({
    id: r.id, name: r.name, category: r.category, description: r.description || "",
    content: r.content, version: r.version, tags: parseTags(r.tags),
    isBuiltin: r.is_builtin === 1, usageCount: r.usage_count, replacesId: r.replaces_id || null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  }))
}

export function getPrompt(id: string): Prompt | null {
  const row = stmts.getPrompt.get(id) as DbPromptRow | undefined
  if (!row) return null
  return {
    id: row.id, name: row.name, category: row.category, description: row.description || "",
    content: row.content, version: row.version, tags: parseTags(row.tags),
    isBuiltin: row.is_builtin === 1, usageCount: row.usage_count, replacesId: row.replaces_id || null,
    createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

export function updatePromptContent(id: string, content: string, changeNote = ""): Prompt | null {
  const prompt = stmts.getPrompt.get(id) as DbPromptRow | undefined
  if (!prompt) return null

  const versionId = `${id}_v${prompt.version}`
  stmts.insertPromptVersion.run(versionId, id, prompt.version, prompt.content, changeNote, new Date().toISOString())

  const now = new Date().toISOString()
  stmts.updatePromptContent.run(content, now, id)

  return getPrompt(id)
}

export function deletePrompt(id: string): void {
  stmts.deletePrompt.run(id)
}

export function recordPromptUsage(id: string): void {
  stmts.updatePromptUsage.run(id)
}

export function listPromptVersions(promptId: string): PromptVersion[] {
  return (stmts.listPromptVersions.all(promptId) as DbPromptVersionRow[]).map((r) => ({
    id: r.id, promptId: r.prompt_id, version: r.version,
    content: r.content, changeNote: r.change_note, createdAt: r.created_at,
  }))
}

export function getPromptVersion(promptId: string, version: number): PromptVersion | null {
  const row = stmts.getPromptVersion.get(promptId, version) as DbPromptVersionRow | undefined
  if (!row) return null
  return {
    id: row.id, promptId: row.prompt_id, version: row.version,
    content: row.content, changeNote: row.change_note, createdAt: row.created_at,
  }
}

export function getEffectivePrompt(builtinId: string): { id: string; content: string; isReplacement: boolean } | null {
  const replacement = db.prepare(
    "SELECT * FROM prompts WHERE replaces_id = ? LIMIT 1"
  ).get(builtinId) as DbPromptRow | undefined

  if (replacement) {
    return {
      id: replacement.id,
      content: replacement.content,
      isReplacement: true,
    }
  }

  const builtin = stmts.getPrompt.get(builtinId) as DbPromptRow | undefined
  if (!builtin) return null

  return {
    id: builtin.id,
    content: builtin.content,
    isReplacement: false,
  }
}

// ── 文章评分 ──────────────────────────────────────────────────────────────────

interface SaveArticleScoreInput {
  userId: string
  articleId: string
  title: string
  platform?: string
  views?: number | null
  shares?: number | null
  likes?: number | null
  comments?: number | null
  composite?: number | null
  note?: string | null
}

function _mapScoreRow(row: DbArticleScoreRow): ArticleScore {
  return {
    id: row.id,
    userId: row.user_id,
    articleId: row.article_id,
    title: row.title,
    platform: row.platform as "wechat" | "toutiao" | "xiaohongshu",
    views: row.views,
    shares: row.shares,
    likes: row.likes,
    comments: row.comments,
    composite: row.composite,
    note: row.note,
    scoredAt: row.scored_at,
    createdAt: row.created_at,
  }
}

export function saveArticleScore({ userId, articleId, title, platform = "wechat", views, shares, likes, comments, composite, note }: SaveArticleScoreInput): ArticleScore | null {
  const now = new Date().toISOString()

  let calcComposite = composite
  if (calcComposite == null) {
    const v = Math.min((views || 0) / 10000, 1) * 40
    const l = Math.min((likes || 0) / 500, 1) * 30
    const s = Math.min((shares || 0) / 200, 1) * 20
    const c = Math.min((comments || 0) / 100, 1) * 10
    calcComposite = parseFloat((v + l + s + c).toFixed(1))
  }

  db.prepare(`
    INSERT INTO article_scores (user_id, article_id, title, platform, views, shares, likes, comments, composite, note, scored_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, article_id, platform) DO UPDATE SET
      title      = excluded.title,
      views      = excluded.views,
      shares     = excluded.shares,
      likes      = excluded.likes,
      comments   = excluded.comments,
      composite  = excluded.composite,
      note       = excluded.note,
      scored_at  = excluded.scored_at
  `).run(
    userId, articleId, title || "", platform,
    views ?? null, shares ?? null, likes ?? null, comments ?? null,
    calcComposite, note || null, now, now
  )

  return getArticleScore(userId, articleId, platform)
}

export function getArticleScore(userId: string, articleId: string, platform = "wechat"): ArticleScore | null {
  const row = db.prepare(
    "SELECT * FROM article_scores WHERE user_id=? AND article_id=? AND platform=?"
  ).get(userId, articleId, platform) as DbArticleScoreRow | undefined
  if (!row) return null
  return _mapScoreRow(row)
}

export function getArticleScores(userId: string, articleId: string): ArticleScore[] {
  return (db.prepare(
    "SELECT * FROM article_scores WHERE user_id=? AND article_id=? ORDER BY platform"
  ).all(userId, articleId) as DbArticleScoreRow[]).map(_mapScoreRow)
}

export function listArticleScores(userId: string): ArticleScore[] {
  return (db.prepare(
    "SELECT * FROM article_scores WHERE user_id=? ORDER BY composite DESC, created_at DESC"
  ).all(userId) as DbArticleScoreRow[]).map(_mapScoreRow)
}

export function deleteArticleScore(userId: string, articleId: string, platform: string): void {
  db.prepare(
    "DELETE FROM article_scores WHERE user_id=? AND article_id=? AND platform=?"
  ).run(userId, articleId, platform)
}

export function getExampleArticles(userId: string, { goodThreshold = 70, badThreshold = 30, maxEach = 3 }: {
  goodThreshold?: number
  badThreshold?: number
  maxEach?: number
} = {}): { good: ArticleScore[]; bad: ArticleScore[] } {
  const good = (db.prepare(`
    SELECT * FROM article_scores
    WHERE user_id=? AND composite >= ?
    ORDER BY composite DESC LIMIT ?
  `).all(userId, goodThreshold, maxEach) as DbArticleScoreRow[]).map(_mapScoreRow)

  const bad = (db.prepare(`
    SELECT * FROM article_scores
    WHERE user_id=? AND composite <= ?
    ORDER BY composite ASC LIMIT ?
  `).all(userId, badThreshold, maxEach) as DbArticleScoreRow[]).map(_mapScoreRow)

  return { good, bad }
}

// ── Cron 任务管理 ─────────────────────────────────────────────────────────────

export function listCronJobs(userId: string): CronJob[] {
  return (db.prepare("SELECT * FROM cron_jobs WHERE user_id = ? ORDER BY created_at DESC").all(userId) as DbCronJobRow[]).map((r) => ({
    id: r.id, userId: r.user_id, name: r.name, cronExpr: r.cron_expr,
    enabled: r.enabled === 1, topic: r.topic, stylePrompt: r.style_prompt,
    coverPrompt: r.cover_prompt,
    aiConfig: (() => { try { return JSON.parse(r.ai_config) as Record<string, unknown> } catch { return {} } })(),
    wxAppId: r.wx_app_id, wxAppSecret: r.wx_app_secret,
    lastRunAt: r.last_run_at, nextRunAt: r.next_run_at,
    runCount: r.run_count, createdAt: r.created_at, updatedAt: r.updated_at,
  }))
}

export function getCronJob(id: string): CronJob | null {
  const r = db.prepare("SELECT * FROM cron_jobs WHERE id = ?").get(id) as DbCronJobRow | undefined
  if (!r) return null
  return {
    id: r.id, userId: r.user_id, name: r.name, cronExpr: r.cron_expr,
    enabled: r.enabled === 1, topic: r.topic, stylePrompt: r.style_prompt,
    coverPrompt: r.cover_prompt,
    aiConfig: (() => { try { return JSON.parse(r.ai_config) as Record<string, unknown> } catch { return {} } })(),
    wxAppId: r.wx_app_id, wxAppSecret: r.wx_app_secret,
    lastRunAt: r.last_run_at, nextRunAt: r.next_run_at,
    runCount: r.run_count, createdAt: r.created_at, updatedAt: r.updated_at,
  }
}

export function createCronJob({ id, userId, name, cronExpr, enabled = true, topic, stylePrompt, coverPrompt, aiConfig = {}, wxAppId, wxAppSecret, nextRunAt }: {
  id: string
  userId: string
  name: string
  cronExpr: string
  enabled?: boolean
  topic?: string | null
  stylePrompt?: string | null
  coverPrompt?: string | null
  aiConfig?: Record<string, unknown>
  wxAppId?: string | null
  wxAppSecret?: string | null
  nextRunAt?: string | null
}): CronJob | null {
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO cron_jobs (id, user_id, name, cron_expr, enabled, topic, style_prompt, cover_prompt, ai_config, wx_app_id, wx_app_secret, next_run_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, userId, name, cronExpr, enabled ? 1 : 0, topic || null, stylePrompt || null, coverPrompt || null, JSON.stringify(aiPreferences(aiConfig)), wxAppId || null, wxAppSecret || null, nextRunAt || null, now, now)
  return getCronJob(id)
}

export function updateCronJob(id: string, update: {
  name?: string
  cronExpr?: string
  enabled?: boolean
  topic?: string | null
  stylePrompt?: string | null
  coverPrompt?: string | null
  aiConfig?: Record<string, unknown>
  wxAppId?: string | null
  wxAppSecret?: string | null
  nextRunAt?: string | null
}): CronJob | null {
  const now = new Date().toISOString()
  const fields: string[] = []
  const vals: unknown[] = []
  if (update.name !== undefined) { fields.push("name = ?"); vals.push(update.name) }
  if (update.cronExpr !== undefined) { fields.push("cron_expr = ?"); vals.push(update.cronExpr) }
  if (update.enabled !== undefined) { fields.push("enabled = ?"); vals.push(update.enabled ? 1 : 0) }
  if (update.topic !== undefined) { fields.push("topic = ?"); vals.push(update.topic || null) }
  if (update.stylePrompt !== undefined) { fields.push("style_prompt = ?"); vals.push(update.stylePrompt || null) }
  if (update.coverPrompt !== undefined) { fields.push("cover_prompt = ?"); vals.push(update.coverPrompt || null) }
  if (update.aiConfig !== undefined) { fields.push("ai_config = ?"); vals.push(JSON.stringify(aiPreferences(update.aiConfig))) }
  if (update.wxAppId !== undefined) { fields.push("wx_app_id = ?"); vals.push(update.wxAppId || null) }
  if (update.wxAppSecret !== undefined) { fields.push("wx_app_secret = ?"); vals.push(update.wxAppSecret || null) }
  if (update.nextRunAt !== undefined) { fields.push("next_run_at = ?"); vals.push(update.nextRunAt || null) }
  fields.push("updated_at = ?"); vals.push(now)
  vals.push(id)
  if (fields.length > 1) db.prepare(`UPDATE cron_jobs SET ${fields.join(", ")} WHERE id = ?`).run(...vals)
  return getCronJob(id)
}

export function deleteCronJob(id: string): void {
  db.prepare("DELETE FROM cron_jobs WHERE id = ?").run(id)
}

export function updateCronJobRunStats(id: string, { lastRunAt, nextRunAt, runCount }: { lastRunAt: string; nextRunAt: string | null; runCount: number }): void {
  db.prepare("UPDATE cron_jobs SET last_run_at = ?, next_run_at = ?, run_count = ?, updated_at = ? WHERE id = ?")
    .run(lastRunAt, nextRunAt, runCount, new Date().toISOString(), id)
}

// ── Cron 执行日志 ─────────────────────────────────────────────────────────────

export function createCronLog({ jobId, userId, topic }: { jobId: string; userId: string; topic?: string | null }): number {
  const now = new Date().toISOString()
  const result = db.prepare(`
    INSERT INTO cron_logs (job_id, user_id, status, topic, steps, started_at)
    VALUES (?, ?, 'running', ?, '[]', ?)
  `).run(jobId, userId, topic || null, now)
  return Number(result.lastInsertRowid)
}

export function updateCronLog(logId: number, update: {
  status?: string
  topic?: string | null
  articleTitle?: string | null
  articleId?: string | null
  mediaId?: string | null
  steps?: unknown[]
  errorMsg?: string | null
  finishedAt?: string | null
}): void {
  const fields: string[] = []
  const vals: unknown[] = []
  if (update.status !== undefined) { fields.push("status = ?"); vals.push(update.status) }
  if (update.topic !== undefined) { fields.push("topic = ?"); vals.push(update.topic) }
  if (update.articleTitle !== undefined) { fields.push("article_title = ?"); vals.push(update.articleTitle) }
  if (update.articleId !== undefined) { fields.push("article_id = ?"); vals.push(update.articleId) }
  if (update.mediaId !== undefined) { fields.push("media_id = ?"); vals.push(update.mediaId) }
  if (update.steps !== undefined) { fields.push("steps = ?"); vals.push(JSON.stringify(update.steps)) }
  if (update.errorMsg !== undefined) { fields.push("error_msg = ?"); vals.push(update.errorMsg) }
  if (update.finishedAt !== undefined) { fields.push("finished_at = ?"); vals.push(update.finishedAt) }
  if (!fields.length) return
  vals.push(logId)
  db.prepare(`UPDATE cron_logs SET ${fields.join(", ")} WHERE id = ?`).run(...vals)
}

export function listCronLogs(jobId: string, limit = 20): CronLog[] {
  return (db.prepare("SELECT * FROM cron_logs WHERE job_id = ? ORDER BY started_at DESC LIMIT ?").all(jobId, limit) as DbCronLogRow[]).map((r) => ({
    id: r.id, jobId: r.job_id, userId: r.user_id, status: r.status as "running" | "success" | "error",
    topic: r.topic, articleTitle: r.article_title, articleId: r.article_id, mediaId: r.media_id,
    steps: (() => { try { return JSON.parse(r.steps) as CronLog["steps"] } catch { return [] } })(),
    errorMsg: r.error_msg, startedAt: r.started_at, finishedAt: r.finished_at,
  })) as CronLog[]
}

export function listAllCronLogs(userId: string, limit = 50): CronLog[] {
  return (db.prepare("SELECT * FROM cron_logs WHERE user_id = ? ORDER BY started_at DESC LIMIT ?").all(userId, limit) as DbCronLogRow[]).map((r) => ({
    id: r.id, jobId: r.job_id, userId: r.user_id, status: r.status as "running" | "success" | "error",
    topic: r.topic, articleTitle: r.article_title, articleId: r.article_id, mediaId: r.media_id,
    steps: (() => { try { return JSON.parse(r.steps) as CronLog["steps"] } catch { return [] } })(),
    errorMsg: r.error_msg, startedAt: r.started_at, finishedAt: r.finished_at,
  })) as CronLog[]
}

console.log(`[DB] SQLite 已连接：${DB_PATH}`)
