import fs from "node:fs"
import os from "node:os"
import { logger } from "../logger.ts"

export type BrowserQueueErrorCode = "timeout" | "aborted" | "low_memory"

export class BrowserQueueError extends Error {
  readonly code: BrowserQueueErrorCode

  constructor(code: BrowserQueueErrorCode, message: string) {
    super(message)
    this.code = code
    this.name = "BrowserQueueError"
  }
}

export interface BrowserSlotOptions {
  label: string
  accountKey?: string
  signal?: AbortSignal
  waitTimeoutMs?: number
  minAvailableMb?: number
}

export interface BrowserSlotLease {
  readonly id: number
  readonly label: string
  readonly accountKey: string
  readonly waitedMs: number
  release(): void
}

export interface BrowserQueueStats {
  maxConcurrency: number
  activeCount: number
  activeLabels: string[]
  queuedCount: number
  queuedAccounts: string[]
}

export interface BrowserQueueConfig {
  maxConcurrency?: number
  cooldownMs?: number
  defaultWaitTimeoutMs?: number
  minAvailableMb?: number
  memoryRetryCount?: number
  memoryRetryDelayMs?: number
  readAvailableMemoryMb?: () => number | null
}

/**
 * 低内存环境通用 Chromium 启动参数：
 * - --disable-dev-shm-usage：共享内存落到硬盘 /tmp，不占用物理内存 /dev/shm
 * - --disable-gpu：禁用 GPU 进程，减少常驻内存
 * - --js-flags=--max-old-space-size=256：限制单个渲染进程 V8 堆上限
 * - --disk-cache-size=52428800：限制磁盘缓存大小（50MB）
 */
export const LOW_MEMORY_BROWSER_ARGS: readonly string[] = [
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--js-flags=--max-old-space-size=256",
  "--disk-cache-size=52428800",
]

export function mergeBrowserArgs(baseArgs: readonly string[] = []): string[] {
  const seen = new Set<string>()
  const merged: string[] = []
  for (const arg of [...baseArgs, ...LOW_MEMORY_BROWSER_ARGS]) {
    if (!arg || seen.has(arg)) continue
    seen.add(arg)
    merged.push(arg)
  }
  return merged
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw || "", 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw || "", 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

/**
 * 读取系统可用内存（MB）。
 * Linux 下优先读 /proc/meminfo 的 MemAvailable（包含可回收缓存，比 os.freemem 准确）；
 * 其他平台回退到 os.freemem()。
 */
export function getAvailableMemoryMb(): number | null {
  if (process.platform === "linux") {
    try {
      const text = fs.readFileSync("/proc/meminfo", "utf8")
      const match = text.match(/^MemAvailable:\s+(\d+)\s+kB$/m)
      if (match) {
        return Math.floor(Number.parseInt(match[1], 10) / 1024)
      }
    } catch {
      // 回退到 os.freemem
    }
  }
  const free = os.freemem()
  return Number.isFinite(free) ? Math.floor(free / (1024 * 1024)) : null
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new BrowserQueueError("aborted", "浏览器排队等待已取消"))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(new BrowserQueueError("aborted", "浏览器排队等待已取消"))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    timer.unref?.()
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

interface ActiveSlot {
  id: number
  label: string
  accountKey: string
  startedAt: number
}

interface QueueWaiter {
  id: number
  label: string
  accountKey: string
  enqueuedAt: number
  minAvailableMb: number
  signal?: AbortSignal
  timer?: ReturnType<typeof setTimeout>
  onAbort?: () => void
  resolve: (_lease: BrowserSlotLease) => void
  reject: (_error: Error) => void
  settled: boolean
}

export function createBrowserQueue(config: BrowserQueueConfig = {}) {
  const maxConcurrency = Math.max(1, config.maxConcurrency ?? parsePositiveInt(process.env.BROWSER_MAX_CONCURRENCY, 1))
  const cooldownMs = config.cooldownMs ?? parseNonNegativeInt(process.env.BROWSER_QUEUE_COOLDOWN_MS, 250)
  const defaultWaitTimeoutMs = config.defaultWaitTimeoutMs ?? parsePositiveInt(process.env.BROWSER_QUEUE_WAIT_TIMEOUT_MS, 120_000)
  const defaultMinAvailableMb = config.minAvailableMb ?? parseNonNegativeInt(process.env.BROWSER_MIN_AVAILABLE_MB, 160)
  const memoryRetryCount = config.memoryRetryCount ?? 3
  const memoryRetryDelayMs = config.memoryRetryDelayMs ?? 1_500
  const readAvailableMemoryMb = config.readAvailableMemoryMb ?? getAvailableMemoryMb

  let nextId = 1
  const active = new Map<number, ActiveSlot>()
  const waiting: QueueWaiter[] = []
  let lastServedAccount: string | null = null
  let cooldownTimer: ReturnType<typeof setTimeout> | null = null
  let inCooldown = false

  function cleanupWaiter(waiter: QueueWaiter): void {
    if (waiter.timer) {
      clearTimeout(waiter.timer)
      waiter.timer = undefined
    }
    if (waiter.signal && waiter.onAbort) {
      waiter.signal.removeEventListener("abort", waiter.onAbort)
      waiter.onAbort = undefined
    }
  }

  function removeWaiter(waiter: QueueWaiter): void {
    const idx = waiting.indexOf(waiter)
    if (idx >= 0) waiting.splice(idx, 1)
    cleanupWaiter(waiter)
  }

  /**
   * 不同账号公平调度：
   * 若队列中存在与刚执行完账号不同的等待者，优先唤醒第一个不同账号的请求，避免单账号批量任务饿死其他账号。
   */
  function pickNextWaiter(): QueueWaiter | undefined {
    if (waiting.length === 0) return undefined
    if (lastServedAccount) {
      const otherIdx = waiting.findIndex(item => item.accountKey !== lastServedAccount)
      if (otherIdx >= 0) {
        return waiting.splice(otherIdx, 1)[0]
      }
    }
    return waiting.shift()
  }

  async function ensureMemoryReady(minAvailableMb: number, signal?: AbortSignal): Promise<void> {
    if (minAvailableMb <= 0) return
    for (let attempt = 0; attempt <= memoryRetryCount; attempt++) {
      if (signal?.aborted) {
        throw new BrowserQueueError("aborted", "浏览器排队等待已取消")
      }
      const availableMb = readAvailableMemoryMb()
      if (availableMb === null || availableMb >= minAvailableMb) {
        return
      }
      if (attempt < memoryRetryCount) {
        logger.warn("BROWSER-QUEUE", "系统可用内存偏低，等待回收后启动浏览器", {
          availableMb,
          minAvailableMb,
          attempt: attempt + 1,
        })
        await sleepWithSignal(memoryRetryDelayMs, signal)
      } else {
        logger.warn("BROWSER-QUEUE", "系统可用内存持续不足，拒绝启动浏览器以保护服务稳定", {
          availableMb,
          minAvailableMb,
        })
        throw new BrowserQueueError("low_memory", `服务器当前可用内存不足（约 ${availableMb}MB），请稍后重试`)
      }
    }
  }

  function scheduleDrain(): void {
    if (inCooldown || active.size >= maxConcurrency || waiting.length === 0) return
    const next = pickNextWaiter()
    if (!next) return
    cleanupWaiter(next)
    if (next.settled) {
      scheduleDrain()
      return
    }
    grantToWaiter(next)
  }

  function releaseSlot(slotId: number): void {
    const slot = active.get(slotId)
    if (!slot) return
    active.delete(slotId)
    lastServedAccount = slot.accountKey

    if (waiting.length === 0) return

    if (cooldownMs > 0) {
      inCooldown = true
      if (cooldownTimer) clearTimeout(cooldownTimer)
      cooldownTimer = setTimeout(() => {
        cooldownTimer = null
        inCooldown = false
        scheduleDrain()
      }, cooldownMs)
      cooldownTimer.unref?.()
    } else {
      scheduleDrain()
    }
  }

  function grantToWaiter(waiter: QueueWaiter): void {
    const slot: ActiveSlot = {
      id: waiter.id,
      label: waiter.label,
      accountKey: waiter.accountKey,
      startedAt: Date.now(),
    }
    active.set(slot.id, slot)

    void ensureMemoryReady(waiter.minAvailableMb, waiter.signal).then(() => {
      if (waiter.settled || waiter.signal?.aborted) {
        releaseSlot(slot.id)
        if (!waiter.settled) {
          waiter.settled = true
          waiter.reject(new BrowserQueueError("aborted", "浏览器排队等待已取消"))
        }
        return
      }
      waiter.settled = true
      let released = false
      const waitedMs = Date.now() - waiter.enqueuedAt
      if (waitedMs >= 500) {
        logger.info("BROWSER-QUEUE", "排队完成，开始执行浏览器任务", {
          label: waiter.label,
          accountKey: waiter.accountKey,
          waitedMs,
          remainingQueued: waiting.length,
        })
      }
      waiter.resolve({
        id: slot.id,
        label: slot.label,
        accountKey: slot.accountKey,
        waitedMs,
        release: () => {
          if (released) return
          released = true
          releaseSlot(slot.id)
        },
      })
    }).catch((error: unknown) => {
      releaseSlot(slot.id)
      if (!waiter.settled) {
        waiter.settled = true
        waiter.reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  function acquireBrowserSlot(options: BrowserSlotOptions): Promise<BrowserSlotLease> {
    const label = options.label
    const accountKey = (options.accountKey || "anonymous").trim() || "anonymous"
    const waitTimeoutMs = options.waitTimeoutMs ?? defaultWaitTimeoutMs
    const minAvailableMb = options.minAvailableMb ?? defaultMinAvailableMb
    const signal = options.signal

    if (signal?.aborted) {
      return Promise.reject(new BrowserQueueError("aborted", "浏览器排队等待已取消"))
    }

    return new Promise<BrowserSlotLease>((resolve, reject) => {
      const waiter: QueueWaiter = {
        id: nextId++,
        label,
        accountKey,
        enqueuedAt: Date.now(),
        minAvailableMb,
        signal,
        resolve,
        reject,
        settled: false,
      }

      if (!inCooldown && active.size < maxConcurrency && waiting.length === 0) {
        grantToWaiter(waiter)
        return
      }

      if (waitTimeoutMs > 0) {
        waiter.timer = setTimeout(() => {
          if (waiter.settled) return
          waiter.settled = true
          removeWaiter(waiter)
          logger.warn("BROWSER-QUEUE", "浏览器排队等待超时", {
            label,
            accountKey,
            waitTimeoutMs,
            activeLabels: Array.from(active.values()).map(s => s.label),
          })
          reject(new BrowserQueueError("timeout", "浏览器任务排队人数较多，等待超时，请稍后重试"))
        }, waitTimeoutMs)
        waiter.timer.unref?.()
      }

      if (signal) {
        waiter.onAbort = () => {
          if (waiter.settled) return
          waiter.settled = true
          removeWaiter(waiter)
          reject(new BrowserQueueError("aborted", "浏览器排队等待已取消"))
        }
        signal.addEventListener("abort", waiter.onAbort, { once: true })
      }

      waiting.push(waiter)
      logger.info("BROWSER-QUEUE", "浏览器正在执行其他任务，已进入串行等待队列", {
        label,
        accountKey,
        queuePosition: waiting.length,
        activeLabels: Array.from(active.values()).map(s => s.label),
      })
    })
  }

  async function withBrowserSlot<T>(
    options: BrowserSlotOptions,
    task: (_lease: BrowserSlotLease) => Promise<T>,
  ): Promise<T> {
    const lease = await acquireBrowserSlot(options)
    try {
      return await task(lease)
    } finally {
      lease.release()
    }
  }

  function getBrowserQueueStats(): BrowserQueueStats {
    return {
      maxConcurrency,
      activeCount: active.size,
      activeLabels: Array.from(active.values()).map(s => s.label),
      queuedCount: waiting.length,
      queuedAccounts: waiting.map(w => w.accountKey),
    }
  }

  return {
    acquireBrowserSlot,
    withBrowserSlot,
    getBrowserQueueStats,
  }
}

const globalBrowserQueue = createBrowserQueue()

export const acquireBrowserSlot = globalBrowserQueue.acquireBrowserSlot
export const withBrowserSlot = globalBrowserQueue.withBrowserSlot
export const getBrowserQueueStats = globalBrowserQueue.getBrowserQueueStats
