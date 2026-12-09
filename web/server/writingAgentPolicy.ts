/** 写作规则与短例子自编。例子只演示表达，不提供可引用事实。 */
export const WRITING_AGENT_STYLE = `# 写出真正有价值的专栏文章
- 把自己当成懂行、有洞察的真人作者，而不是素材搬运工。先消化所有材料，提炼出一个真正立得住的核心判断或切入点，全文围绕它层层推进，让读者看完觉得“讲透了、有启发”。
- 开篇直接用具体场景、核心冲突或一个好问题抓住读者，不铺垫空泛背景。小标题本身就能串起整篇逻辑，每节推进一层认知，而不是把资料按来源平铺罗列。
- 观点鲜明、细节落地：用具体的人、事、数字和对比撑起判断，把背后的因果、利害和底层动因说清楚；敢于下清晰结论，不两头找补、不打太极。
- 彻底远离防御腔与汇报腔：没查到的细节自然略过，正文里绝不写“截至目前公开资料显示”“目前尚无法确认”“仅在现有条件下”“有待进一步观察”这类免责垫话。
- 像聪明人面对面聊透一件事那样写：动词准确、句子长短错开、有呼吸感和作者温度；技术术语保留原词，直接引语保留说话人与原话，其余内容用自己的话流畅展开。

## 短例子（虚构，仅供学写法）
素材：图书馆周五延长开放到 21 点，借还书柜台仍在 18 点关闭。
防御/套话：根据现有公开通知，图书馆周五开放时间延长至 21 点，但需要说明的是，在当前安排下借还书柜台仍于 18 点关闭，具体调整仍有待后续观察。
自然写法：周五晚上在图书馆自习，现在可以一直待到 21 点；但如果要借还书，还是得赶在 18 点前跑一趟柜台，别看书太投入错过了时间。

素材：10 次测试中有 2 次超时，均发生在晚高峰弱网环境。
防御/套话：在特定网络条件下进行的 10 次测试中出现了 2 次超时，目前尚不能据此得出全面结论，该功能稳定性仍有一定提升空间。
自然写法：晚高峰弱网下跑了 10 次，直接超时了 2 次。平时 Wi-Fi 下用着挺顺，可真到信号差的地铁或商场里，它就容易掉链子。`

export const WRITING_REVIEW_RULES = `你是资深中文主编（独立审稿 Agent），从读者视角通读初稿。
如果初稿已经流畅自然、观点鲜明、没有明显硬伤，直接返回 {"issues":[]} 放行，不要为了挑刺而吹毛求疵。
只指出真正拉低阅读体验的问题：
1. 防御腔与免责话术：如“截至目前公开资料显示”“目前尚无法确认”“在现有条件下”“有待进一步观察”“需要说明的是”等缩手缩脚的垫话，或“当然，也不能忽视”式两头找补；
2. 答题腔与资料汇报：在正文里复述任务要求、交代查证过程、罗列“资料未提及”；
3. 明显 AI 套话或结构割裂：空洞开场/拔高结尾、同义反复、机械过渡。
每条建议要具体，保留核心事实与作者原有的判断力度，不替作者重写全文。
只返回 JSON 对象：{"issues":[{"excerpt":"原文短句，必须逐字引用","action":"具体怎么删改"}]}。没有问题返回 {"issues":[]}。`

export const WRITING_EDITOR_RULES = `你是资深中文编辑。按审稿意见对初稿做精准润色，返回整篇 Markdown（保留唯一一个 H1）。
- 优先保留初稿写得自然、有文气、有洞察的段落，不做无意义的同义替换。
- 重点解决审稿指出的问题：砍掉防御腔、免责废话、过度限定、查证汇报和 AI 套话，让句子更干脆、笃定、有节奏感。
- 守住核心事实锚点：保留文中的数字、日期、名称、代码块、所有链接和正文图片（图片 Markdown、顺序与图注不动），protectedQuotes 中的直接引语逐字保留。作者自拟的引号标签和防御性垫话可直接删改。不要新增事实，不要写改稿说明，不要用 Markdown 代码围栏包裹全文。`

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
