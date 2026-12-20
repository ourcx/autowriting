/**
 * PostHog Logs（OpenTelemetry OTLP 导出）
 *
 * 仅导出通过 `posthogLogger` 显式写入的日志行；应用已有的 logger（server/logger.ts）不会被导出。
 * 如需把已有日志也送入 PostHog，可在 server/logger.ts 的 log() 中额外调用一次
 * `posthogLogger.<level>(module, message)`（该调用即为接入已有日志的唯一改动）。
 *
 * - 直接使用 LoggerProvider 构造出的 logger，不依赖全局 `logs` API
 * - 缺少配置时不影响启动；非生产环境输出一次警告
 * - 日志由 BatchLogRecordProcessor 在后台批量发送，写入时不等待；仅在进程退出信号时 flush
 */
import { SeverityNumber, type Logger } from "@opentelemetry/api-logs"
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http"
import { resourceFromAttributes } from "@opentelemetry/resources"
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs"
import { logger } from "./logger.ts"

const TOKEN_ENV = "POSTHOG_PROJECT_TOKEN"
const HOST_ENV = "POSTHOG_HOST"
const SERVICE_NAME = "autowriting-server"
const FLUSH_TIMEOUT_MS = 2000

type Level = "debug" | "info" | "warn" | "error"
type Attributes = Record<string, string | number | boolean>

const LEVELS: Record<Level, { severityText: string; severityNumber: SeverityNumber }> = {
  debug: { severityText: "DEBUG", severityNumber: SeverityNumber.DEBUG },
  info: { severityText: "INFO", severityNumber: SeverityNumber.INFO },
  warn: { severityText: "WARN", severityNumber: SeverityNumber.WARN },
  error: { severityText: "ERROR", severityNumber: SeverityNumber.ERROR },
}

let otelLogger: Logger | null | undefined

function registerShutdownFlush(provider: LoggerProvider): void {
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      const timeout = new Promise<void>((resolve) => { setTimeout(resolve, FLUSH_TIMEOUT_MS).unref?.() })
      void Promise.race([provider.shutdown().catch(() => undefined), timeout]).finally(() => {
        // 监听器已随 once 移除，重新发送同一信号以保持默认的退出行为
        process.kill(process.pid, signal)
      })
    })
  }
}

function getOtelLogger(): Logger | null {
  if (otelLogger !== undefined) return otelLogger
  try {
    const token = process.env[TOKEN_ENV] || process.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN
    const host = (process.env[HOST_ENV] || process.env.VITE_PUBLIC_POSTHOG_HOST || "").replace(/\/+$/, "")
    if (!token || !host) {
      otelLogger = null
      if (process.env.NODE_ENV !== "production") {
        const missing = !token ? TOKEN_ENV : HOST_ENV
        logger.warn(
          "POSTHOG",
          `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`,
        )
      }
      return null
    }
    const provider = new LoggerProvider({
      resource: resourceFromAttributes({
        "service.name": SERVICE_NAME,
        "deployment.environment": process.env.NODE_ENV || "development",
      }),
      processors: [
        new BatchLogRecordProcessor({
          exporter: new OTLPLogExporter({
            url: `${host}/i/v1/logs`,
            headers: { Authorization: `Bearer ${token}` },
          }),
        }),
      ],
    })
    otelLogger = provider.getLogger(SERVICE_NAME)
    registerShutdownFlush(provider)
    return otelLogger
  } catch {
    otelLogger = null
    return null
  }
}

function emit(level: Level, module: string, body: string, attributes?: Attributes): void {
  try {
    const target = getOtelLogger()
    if (!target) return
    target.emit({
      ...LEVELS[level],
      body,
      attributes: { module, ...attributes },
    })
  } catch {
    // 日志导出失败不能影响业务
  }
}

/** 专用于 PostHog 的 logger：只有经过它写入的日志行才会被导出 */
export const posthogLogger = {
  debug: (module: string, body: string, attributes?: Attributes) => emit("debug", module, body, attributes),
  info: (module: string, body: string, attributes?: Attributes) => emit("info", module, body, attributes),
  warn: (module: string, body: string, attributes?: Attributes) => emit("warn", module, body, attributes),
  error: (module: string, body: string, attributes?: Attributes) => emit("error", module, body, attributes),
}
