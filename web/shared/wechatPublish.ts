import { z } from "zod"

export const wechatCommentModeSchema = z.enum(["keep", "all", "fans", "off"])

export const wechatBrowserPublishOptionsSchema = z.object({
  declareOriginal: z.boolean().default(false),
  commentMode: wechatCommentModeSchema.default("keep"),
  enableAllAds: z.boolean().default(false),
  notifyFans: z.boolean().default(false),
})

export const wechatPublishConfigSchema = z.object({
  defaultAuthor: z.string().trim().max(64).default(""),
  defaultContentSourceUrl: z.string().trim().max(500).default(""),
  declareOriginal: z.boolean().default(false),
  commentMode: wechatCommentModeSchema.default("all"),
  enableAllAds: z.boolean().default(false),
  notifyFans: z.boolean().default(false),
  needOpenComment: z.boolean().default(true),
  onlyFansCanComment: z.boolean().default(false),
  defaultDigestPrefix: z.string().trim().max(60).default(""),
  newspicDefaultTags: z.string().trim().max(120).default(""),
})

export type WechatCommentMode = z.infer<typeof wechatCommentModeSchema>
export type WechatBrowserPublishOptions = z.infer<typeof wechatBrowserPublishOptionsSchema>
export type WechatPublishConfig = z.infer<typeof wechatPublishConfigSchema>

export const DEFAULT_WECHAT_BROWSER_PUBLISH_OPTIONS: WechatBrowserPublishOptions = {
  declareOriginal: false,
  commentMode: "keep",
  enableAllAds: false,
  notifyFans: false,
}

export const DEFAULT_WECHAT_PUBLISH_CONFIG: WechatPublishConfig = {
  defaultAuthor: "",
  defaultContentSourceUrl: "",
  declareOriginal: false,
  commentMode: "all",
  enableAllAds: false,
  notifyFans: false,
  needOpenComment: true,
  onlyFansCanComment: false,
  defaultDigestPrefix: "",
  newspicDefaultTags: "",
}
