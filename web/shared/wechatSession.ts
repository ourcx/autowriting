export type WechatSessionStatus = "none" | "active" | "expired"

export type WechatSessionSource = "qr_scan" | "cookie_import"

export type WechatQrLoginPhase =
  | "waiting_scan"
  | "scanned"
  | "connected"
  | "expired"
  | "cancelled"
  | "error"

export const WECHAT_KEEPALIVE_INTERVAL_OPTIONS = [5, 8, 12, 24] as const
export type WechatKeepAliveIntervalHours = (typeof WECHAT_KEEPALIVE_INTERVAL_OPTIONS)[number]

export interface WechatSessionPublicStatus {
  connected: boolean
  status: WechatSessionStatus
  source: WechatSessionSource | null
  accountName: string | null
  accountAvatar?: string | null
  cookieCount: number
  keepAliveEnabled: boolean
  keepAliveIntervalHours: number
  connectedAt: string | null
  lastKeepAliveAt: string | null
  lastUsedAt: string | null
  lastError: string | null
}

export interface WechatQrStartResponse {
  loginId: string
  status: WechatQrLoginPhase
  qrDataUrl: string
  expiresAt: string
  message: string
}

export interface WechatQrPollResponse {
  loginId: string
  status: WechatQrLoginPhase
  qrDataUrl?: string
  expiresAt?: string
  message: string
  session?: WechatSessionPublicStatus
}

export const EMPTY_WECHAT_SESSION_STATUS: WechatSessionPublicStatus = {
  connected: false,
  status: "none",
  source: null,
  accountName: null,
  accountAvatar: null,
  cookieCount: 0,
  keepAliveEnabled: true,
  keepAliveIntervalHours: 5,
  connectedAt: null,
  lastKeepAliveAt: null,
  lastUsedAt: null,
  lastError: null,
}
