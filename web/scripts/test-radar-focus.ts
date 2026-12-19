import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { focusedRadarPitches, matchRadarFocus, radarFocusKeywords } from "../shared/radarFocus.ts"
import type { RadarPitchCard, RadarSource } from "../shared/growthEngine.ts"

const source = (name: string, patch: Partial<RadarSource> = {}): RadarSource => ({
  id: name, name, kind: "keyword", keywords: "", enabled: true, addedAt: "2026-12-01T00:00:00Z", ...patch,
})
const pitch = (id: string, sourceTitle: string, patch: Partial<RadarPitchCard> = {}): RadarPitchCard => ({
  id, sourceTitle, title: "可验证的选题", angle: "读者问题", differentiation: "补充一手资料",
  sourceName: "热榜", sourceUrl: "https://example.invalid/news", rawMaterials: "测试资料",
  suggestedTask: "核实事实", tags: [], origin: "hot_board", generatedAt: "2026-12-01T00:00:00Z", ...patch,
})

describe("radar focus", () => {
  it("normalizes university student variants and keeps the most specific match", () => {
    const keywords = ["大学生", "高校", "广州大学"]
    assert.equal(matchRadarFocus("大学学生正在报名实习", keywords), "大学生")
    assert.equal(matchRadarFocus("高校学生就业调查", ["大学生"]), "大学生")
    assert.equal(matchRadarFocus("高校发布招生简章", keywords), "高校")
    assert.equal(matchRadarFocus("广州大学公布研究生招生计划", keywords), "广州大学")
    assert.equal(matchRadarFocus("ＡＩ 工具帮助大学生", ["AI"]), "AI")
    assert.equal(matchRadarFocus("某地发生地震，救援正在进行", keywords), null)
    assert.equal(matchRadarFocus("无关新闻", []), null)
  })

  it("extracts enabled non-RSS keywords, splitting Chinese punctuation and deduplicating case", () => {
    const keywords = radarFocusKeywords([
      source("高校", { keywords: " 大学生，广州大学、AI,ai, a " }),
      source("地震", { enabled: false, keywords: "救援" }),
      source("校园订阅", { kind: "rss", keywords: "地震" }),
    ])
    assert.deepEqual(keywords, ["高校", "大学生", "广州大学", "ai"])
  })

  it("filters old cached irrelevant pitches even when generated explanations look useful", () => {
    const sources = [source("大学生"), source("地震", { enabled: false })]
    const old = pitch("old", "地震救援", { title: "值得分析的热点", differentiation: "最新报道", matchedKeyword: "大学生" })
    const relevant = pitch("relevant", "大学学生就业趋势")
    assert.deepEqual(focusedRadarPitches([old, relevant], sources).map(item => item.id), ["relevant"])
  })

  it("allows only enabled RSS sources without treating RSS names as topical keywords", () => {
    const sources = [source("高校"), source("官方订阅", { kind: "rss" }), source("停用订阅", { kind: "rss", enabled: false })]
    const subscribed = pitch("rss", "政策更新", { origin: "rss", sourceName: "官方订阅" })
    const disabled = pitch("disabled", "政策更新", { origin: "rss", sourceName: "停用订阅" })
    const impostor = pitch("impostor", "官方订阅消息", { sourceName: "官方订阅" })
    assert.deepEqual(focusedRadarPitches([disabled, impostor, subscribed], sources).map(item => item.id), ["rss"])
  })

  it("prioritizes source evidence, then RSS, then explanation, and sorts equal relevance by date", () => {
    const sources = [source("高校"), source("订阅", { kind: "rss" })]
    const input = [
      pitch("explanation", "其他消息", { title: "高校调查", publishedAt: "2026-12-19" }),
      pitch("old", "高校公告", { publishedAt: "2026-12-10" }),
      pitch("invalid", "高校公告", { publishedAt: "invalid" }),
      pitch("rss", "订阅公告", { sourceName: "订阅", origin: "rss", publishedAt: "2026-12-19" }),
      pitch("new", "高校公告", { publishedAt: "2026-12-18" }),
      pitch("tie", "高校公告", { publishedAt: "2026-12-18" }),
    ]
    const original = [...input]
    assert.deepEqual(focusedRadarPitches(input, sources).map(item => item.id), ["new", "tie", "old", "invalid", "rss", "explanation"])
    assert.deepEqual(input, original)
  })

  it("preserves the original list when there is no configured focus", () => {
    const input = [pitch("unconfigured", "一般新闻")]
    assert.equal(focusedRadarPitches(input, []), input)
  })
})
