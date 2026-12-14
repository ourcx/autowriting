import assert from "node:assert/strict"
import {
  buildDeterministicPodcastScript,
  buildMonthGrid,
  buildWeekGrid,
  estimateSpeechSeconds,
} from "../shared/editorialStudio.ts"

// 1. 编辑部日历月视图（42格周一至周日）与周视图（7格）
const monthCells = buildMonthGrid(2026, 11, "2026-12-14") // 2026 年 12 月
assert.equal(monthCells.length, 42)
assert.equal(monthCells.filter(c => c.inCurrentMonth).length, 31)
assert.equal(monthCells.filter(c => c.isToday).length, 1)
assert.equal(monthCells.find(c => c.isToday)?.date, "2026-12-14")

const weekCells = buildWeekGrid("2026-12-14", "2026-12-14") // 2026-12-14 是周一
assert.equal(weekCells.length, 7)
assert.equal(weekCells[0].date, "2026-12-14")
assert.equal(weekCells[6].date, "2026-12-20")

// 2. 60秒单人音频导读 & 双人对谈播客脚本生成
const sampleArticle = `# 为什么好的排版本身就是内容力

手机 375px 宽度下，读者决定是否继续读下去只需要三秒。

## 第一章：行宽与呼吸感

控制单段不超过九十个字，并用中英文盘古间距拉开视觉层次。

## 第二章：用信息图代替密密麻麻的文字墙

把流程和对比数据放进图表里，让读者扫一眼就能记住核心结论。
`

const guide = buildDeterministicPodcastScript({
  title: "为什么好的排版本身就是内容力",
  content: sampleArticle,
  mode: "guide",
})
assert.equal(guide.mode, "guide")
assert.ok(guide.turns.length >= 3)
assert.ok(guide.turns.every(t => t.voice === "stella"))
assert.ok(guide.estimatedSeconds >= 20)

const podcast = buildDeterministicPodcastScript({
  title: "为什么好的排版本身就是内容力",
  content: sampleArticle,
  mode: "podcast",
})
assert.equal(podcast.mode, "podcast")
assert.ok(podcast.turns.length >= 6)
assert.ok(podcast.turns.some(t => t.voice === "stella"), "双人播客应包含女声主播 stella")
assert.ok(podcast.turns.some(t => t.voice === "tide"), "双人播客应包含男声主笔 tide")
assert.equal(estimateSpeechSeconds(podcast.turns), podcast.estimatedSeconds)

console.log("editorial studio tests passed:", {
  monthDays: monthCells.filter(c => c.inCurrentMonth).length,
  guideTurns: guide.turns.length,
  podcastTurns: podcast.turns.length,
  podcastSec: podcast.estimatedSeconds,
})
