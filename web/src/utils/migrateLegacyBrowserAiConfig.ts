/**
 * 浏览器端旧版 localStorage AI 配置检测与自动/一键复用同步
 */

import axios from "axios"
import type { PlatformAIConfigView } from "../../shared/platformAiConfig"
import {
  LEGACY_BROWSER_AI_STORAGE_KEY,
  buildLegacyBrowserImportPayload,
  parseLegacyBrowserAiRaw,
  type LegacyBrowserAiSnapshot,
} from "../../shared/legacyBrowserAiConfig"
import { fetchServerStatus } from "../store/useConfigStore"

export { buildLegacyBrowserImportPayload, parseLegacyBrowserAiRaw, type LegacyBrowserAiSnapshot }

export function inspectLegacyBrowserAiConfig(): LegacyBrowserAiSnapshot {
  try {
    const raw = localStorage.getItem(LEGACY_BROWSER_AI_STORAGE_KEY)
    if (!raw) return parseLegacyBrowserAiRaw(null)
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return parseLegacyBrowserAiRaw(parsed)
  } catch {
    return parseLegacyBrowserAiRaw(null)
  }
}

let autoSyncAttempted = false

/**
 * 管理员登录/打开站点时自动检查：
 * 若服务端平台配置尚未保存（updatedAt === null）且本机浏览器存有旧版 AI 密钥，
 * 自动一次性上传并加密托管到服务端，免去重新手动填写。
 */
export async function autoSyncLegacyBrowserAiConfigForAdmin(): Promise<{
  migrated: boolean
  secretCount: number
  secretLabels: string[]
}> {
  if (autoSyncAttempted) return { migrated: false, secretCount: 0, secretLabels: [] }
  const snapshot = inspectLegacyBrowserAiConfig()
  if (!snapshot.hasSecrets) {
    autoSyncAttempted = true
    return { migrated: false, secretCount: 0, secretLabels: [] }
  }
  autoSyncAttempted = true
  try {
    const current = await axios.get<{ config: PlatformAIConfigView }>("/api/admin/ai-config")
    const serverView = current.data.config
    // 仅在服务端从未保存过平台配置时自动迁移，避免覆盖管理员后续在后台修改的配置
    if (serverView.updatedAt) {
      return { migrated: false, secretCount: 0, secretLabels: [] }
    }
    const { payload, importedSecrets, importedLabels } = buildLegacyBrowserImportPayload(
      snapshot.raw,
      serverView,
      { onlyMissingSecrets: true },
    )
    if (!importedSecrets.length) {
      return { migrated: false, secretCount: 0, secretLabels: [] }
    }
    await axios.put("/api/admin/ai-config", payload)
    await fetchServerStatus()
    return { migrated: true, secretCount: importedSecrets.length, secretLabels: importedLabels }
  } catch {
    autoSyncAttempted = false
    return { migrated: false, secretCount: 0, secretLabels: [] }
  }
}

/** 登出后重置自动迁移标记 */
export function resetLegacyBrowserAutoSyncGuard(): void {
  autoSyncAttempted = false
}
