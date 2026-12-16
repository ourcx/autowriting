export type HostedPlatform = "xiaohongshu" | "toutiao"

export type PlatformLoginMethod = "qr_scan" | "sms_code" | "cookie_import"

export type PlatformSessionPhase = "none" | "active" | "expired"

export interface PlatformSessionPublicStatus {
  platform: HostedPlatform
  connected: boolean
  status: PlatformSessionPhase
  source: PlatformLoginMethod | null
  accountName: string | null
  cookieCount: number
  connectedAt: string | null
  lastUsedAt: string | null
  lastError: string | null
}

export type PlatformQrPhase = "waiting_scan" | "scanned" | "connected" | "expired" | "error" | "cancelled"

export interface PlatformQrStartResponse {
  loginId: string
  platform: HostedPlatform
  status: PlatformQrPhase
  qrDataUrl: string
  expiresAt: string
  message: string
}

export interface PlatformQrPollResponse {
  loginId: string
  platform: HostedPlatform
  status: PlatformQrPhase
  qrDataUrl?: string
  expiresAt?: string
  message: string
  session?: PlatformSessionPublicStatus
}

export interface PlatformSmsSendResponse {
  loginId?: string
  platform: HostedPlatform
  status: "code_sent" | "captcha_required" | "error"
  expiresAt?: string
  message: string
}

export interface PlatformSmsVerifyResponse {
  platform: HostedPlatform
  status: "connected" | "error"
  message: string
  session?: PlatformSessionPublicStatus
}

export function emptyPlatformSessionStatus(platform: HostedPlatform): PlatformSessionPublicStatus {
  return {
    platform,
    connected: false,
    status: "none",
    source: null,
    accountName: null,
    cookieCount: 0,
    connectedAt: null,
    lastUsedAt: null,
    lastError: null,
  }
}
