import {
  HUMAN_VOICE_DRAFT_DIRECTIVE,
  HUMAN_VOICE_EDITOR_RULES,
  HUMAN_VOICE_REVIEW_RULES,
} from "./writing/humanVoicePolicy.ts"

/** 写作规则与短例子自编。例子只演示表达，不提供可引用事实。 */
export const WRITING_AGENT_STYLE = `# 写出自然、扎实、有人味的公众号好文章
- 像一个懂行的真人专栏作者，把事情的来龙去脉、真实矛盾和核心判断讲透。不要写成资料拼接简报，也不要刻意咆哮、硬凹金句或用连环反问制造情绪。
- 素材与一手网页是用来支撑判断的论据：精选最有说服力的事实、案例、数字和原话自然融入行文，不报菜名式罗列资料。
- 按本篇任务的体裁、读者和用途组织正文。报道写清发生了什么，指南交代读者怎么做，杂谈展开作者真正关心的问题。同一事实或观点讲清一次，下一段给出新信息。
- 克制、直接、无防御：严格遵守本篇任务的每一条显式禁令；没查到的细节自然略过，不写免责声明、不汇报查证过程、不两头找补。

${HUMAN_VOICE_DRAFT_DIRECTIVE}

## 短例子（虚构，仅供学写法）
素材：某公司周五下午五点临时通知周六全员无偿加班做汇报；员工找直属主管和人事反映，两边互相推让。
生硬简报腔：据反映，该公司存在临时安排周末加班且沟通不畅的情况。相关部门暂未给出明确调整方案。
自然人话写法：周五下午五点，临时通知周六全员加班做汇报。员工找主管，主管说这是上面定的；找人事，人事让回部门协调。一圈问下来，规矩谁都能背，问题没人肯接。`

export const WRITING_REVIEW_RULES = HUMAN_VOICE_REVIEW_RULES

export const WRITING_EDITOR_RULES = HUMAN_VOICE_EDITOR_RULES

const QUOTATION = /“[^”\n]+”|「[^」\n]+」|『[^』\n]+』/g
const ATTRIBUTION = /(?:原话|原文|引文|原句|写道|写明|写着|记载|指出|强调|表示|宣称|提到|回答|回应|说(?:道)?|称)(?:中写道|中|里|是|为)?[ \t：:，,]*$/i
const PARAPHRASE = /(?:换句话说|也就是说|比如说|可以说|简单(?:来|地)?说|通俗(?:地)?说)[ \t：:，,]*$/

// 编辑可以把来源原本没有引号的一整句作为直接引语。局部词语出现在来源中，本身不构成引证。
function sourceQuotesText(source: string, body: string): boolean {
  const endOfSentence = /[。！？!?；;.\n]/
  for (let at = source.indexOf(body); at >= 0; at = source.indexOf(body, at + body.length)) {
    let left = at - 1
    let right = at + body.length
    while (left >= 0 && /[ \t]/.test(source[left])) left--
    while (right < source.length && /[ \t]/.test(source[right])) right++
    const pair = (source[left] || "") + (source[right] || "")
    if (pair === "“”" || pair === "「」" || pair === "『』") return true
    if ((left < 0 || endOfSentence.test(source[left])) &&
      (right >= source.length || endOfSentence.test(source[right]) || endOfSentence.test(body.slice(-1)))) return true
  }
  return false
}

export function protectedDraftQuotes(draft: string, sources?: readonly string[]): string[] {
  const protectedQuotes = new Set<string>()
  for (const match of draft.matchAll(QUOTATION)) {
    const quotation = match[0]
    const prefix = draft.slice(Math.max(0, match.index - 24), match.index)
    if (sources === undefined || (ATTRIBUTION.test(prefix) && !PARAPHRASE.test(prefix))) {
      protectedQuotes.add(quotation)
      continue
    }
    const body = quotation.slice(1, -1).trim()
    if (!body) continue
    if (sources.some(source => sourceQuotesText(source, body))) protectedQuotes.add(quotation)
  }
  return [...protectedQuotes]
}

export function draftAnchorIssues(draft: string, edited: string, protectedQuotes = protectedDraftQuotes(draft)): string[] {
  const issues: string[] = []
  if (!/^#\s+\S/.test(edited) || (edited.match(/^#\s+\S/gm) || []).length !== 1) issues.push("全文要以唯一的一级标题开头。")
  if (edited.length < draft.length * 0.55) issues.push("改稿明显缩短，检查是否删漏段落。")

  // 代码、图片和链接须逐字保留。中文句末标点不属于 URL。
  const groups = [
    { pattern: /```[\s\S]*?```/g, label: "代码块" },
    { pattern: /!\[[^\]\n]*\]\([^)]+\)/g, label: "正文图片" },
    { pattern: /https?:\/\/[^\s<>)\]，。！？；、”」]+/g, label: "来源链接" },
  ]
  let before = draft
  let after = edited
  for (const { pattern, label } of groups) {
    const original = new Set(before.match(pattern) || [])
    const updated = new Set(after.match(pattern) || [])
    const missing = [...original].filter(value => !updated.has(value))
    const added = [...updated].filter(value => !original.has(value))
    if (missing.length) issues.push(`改动或漏掉${label}：${missing.slice(0, 4).map(value => value.slice(0, 200)).join("、")}`)
    if (added.length) issues.push(`加入了初稿没有的${label}：${added.slice(0, 4).map(value => value.slice(0, 200)).join("、")}`)
    before = before.replace(pattern, "")
    after = after.replace(pattern, "")
  }
  const rewrittenQuotes = new Set(edited.match(QUOTATION) || [])
  const missingQuotes = protectedQuotes.filter(value => !rewrittenQuotes.has(value))
  if (missingQuotes.length) issues.push(`改动或漏掉原样引语：${missingQuotes.slice(0, 4).map(value => value.slice(0, 200)).join("、")}`)
  // 修辞性引号里的措辞可以改，但其中的数字仍须单独核对。
  const numbers = (text: string) => new Set(text.replace(/^\s*\d+[.)]\s+/gm, "").match(/\d+(?:[.,]\d+)*/g) || [])
  const original = numbers(before)
  const updated = numbers(after)
  const missing = [...original].filter(value => !updated.has(value))
  const added = [...updated].filter(value => !original.has(value))
  if (missing.length || added.length) issues.push(`数字有变化。须保留：${missing.slice(0, 12).join("、") || "无"}；去除新增：${added.slice(0, 12).join("、") || "无"}。`)
  return issues
}

export function preservesDraftAnchors(draft: string, edited: string): boolean {
  return draftAnchorIssues(draft, edited).length === 0
}
