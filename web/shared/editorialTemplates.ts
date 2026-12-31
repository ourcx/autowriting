/**
 * 新一代刊物级公众号排版主题体系（6 套旗舰主题 + 微信深色模式安全 + 零伪元素依赖）
 * 严格兼容 mp.weixin.qq.com 清洗规则与手机 375px 黄金阅读宽度（每行 20–22 字）。
 */

export type TemplateCategory = "h5" | "editorial" | "tech" | "business" | "column" | "creative" | "custom"

export interface TemplateCategoryMeta {
  id: TemplateCategory
  label: string
  desc: string
}

export const TEMPLATE_CATEGORIES: TemplateCategoryMeta[] = [
  { id: "editorial", label: "精选刊物", desc: "对标一线深度专栏与现代杂志，深色模式友好" },
  { id: "h5", label: "H5 专刊", desc: "六种交互阅读版式的公众号样式" },
  { id: "tech", label: "科技极客", desc: "终端极客、AI 论文、硬件评测与硅谷产品风" },
  { id: "business", label: "商业财经", desc: "黑金投研、经济学人、创投备忘录与数据洞察" },
  { id: "column", label: "经典专栏", desc: "东方美学、人文叙事、资讯与结构化长文样式" },
  { id: "creative", label: "创意手账", desc: "包豪斯、时尚画报、漫画分镜与活力装饰风" },
  { id: "custom", label: "我的样式", desc: "个人新建或 AI 定制的自定义 CSS 模板" },
]

export interface EditorialThemeTemplate {
  id: string
  name: string
  desc: string
  accentColor: string
  css: string
  isBuiltin: true
  createdAt: number
  updatedAt: number
}

interface EditorialPalette {
  id: string
  name: string
  desc: string
  order: number
  accent: string
  accentSoft: string
  accentBorder: string
  ink: string
  body: string
  muted: string
  paper: string
  surface: string
  hairline: string
  fontFamily: string
  headingFont: string
  lineHeight: number
  letterSpacing: string
  details: string
}

const HLJS_DARK_RULES = `
#wemd .wx-code-block {
  margin: 22px 0;
  border-radius: 10px;
  overflow: hidden;
  background: #1e222a;
  border: 1px solid #2d333f;
}
#wemd .wx-code-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 14px;
  background: #252a34;
  border-bottom: 1px solid #303643;
}
#wemd .wx-code-dots {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
#wemd .wx-code-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}
#wemd .wx-code-lang {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: #9aa5b8;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
#wemd .wx-code-block pre.custom {
  margin: 0;
  padding: 14px 16px;
  background: #1e222a;
  border-radius: 0;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
#wemd .wx-code-block pre code.hljs {
  display: block;
  padding: 0;
  background: transparent;
  color: #dce3ee;
  font-size: 13px;
  line-height: 1.65;
  white-space: pre;
  font-family: "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", monospace;
}
#wemd .hljs-comment, #wemd .hljs-quote { color: #7f8c9f; font-style: italic; }
#wemd .hljs-keyword, #wemd .hljs-selector-tag, #wemd .hljs-type, #wemd .hljs-doctag { color: #c792ea; font-weight: 600; }
#wemd .hljs-string, #wemd .hljs-regexp, #wemd .hljs-addition { color: #9ccc65; }
#wemd .hljs-number, #wemd .hljs-literal, #wemd .hljs-attr, #wemd .hljs-variable { color: #f78c6c; }
#wemd .hljs-title, #wemd .hljs-title.function_, #wemd .hljs-section { color: #82aaff; font-weight: 600; }
#wemd .hljs-built_in, #wemd .hljs-class .hljs-title { color: #ffcb6b; }
#wemd .hljs-deletion { color: #ef5350; }
`

/**
 * 供所有旧模板叠加的现代语义组件保底样式（高亮、脚注、多图画廊、指标条、Mac 代码窗、尾标）
 */
export const WECHAT_SEMANTIC_BASE_CSS = `
${HLJS_DARK_RULES}
#wemd mark.wx-highlight {
  padding: 1px 5px;
  border-radius: 3px;
  background: #e6f4ee;
  color: #065f46;
  font-weight: 600;
}
#wemd .wx-ext-link {
  color: #065f46;
  border-bottom: 1px dashed #6ee7b7;
  padding-bottom: 1px;
}
#wemd sup.wx-footnote-ref {
  font-size: 11px;
  font-weight: 600;
  color: #065f46;
  margin-left: 2px;
  vertical-align: super;
}
#wemd .wx-footnotes {
  margin-top: 34px;
  padding: 16px 16px 14px;
  background: #f7f7f5;
  border-top: 2px solid #e2e2dc;
  border-radius: 8px;
}
#wemd .wx-footnotes-title {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #363632;
}
#wemd .wx-footnote-item {
  margin: 0 0 6px;
  font-size: 12px;
  line-height: 1.65;
  color: #5f5f58;
  word-break: break-all;
}
#wemd .wx-footnote-item:last-child { margin-bottom: 0; }
#wemd .wx-footnote-num { color: #065f46; font-weight: 700; }
#wemd .wx-footnote-label { color: #363632; font-weight: 500; }
#wemd .wx-footnotes-url { color: #7a7a72; }
#wemd .wx-gallery-duo {
  width: 100%;
  table-layout: fixed;
  border-collapse: separate;
  border-spacing: 10px 0;
  margin: 24px 0;
}
#wemd .wx-gallery-duo-cell {
  vertical-align: top;
  padding: 0;
  border: 0;
  background: transparent;
}
#wemd .wx-gallery-swipe {
  margin: 26px 0;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
}
#wemd .wx-gallery-track {
  display: block;
  width: 100%;
  max-width: 100%;
  overflow-x: scroll;
  overflow-y: hidden;
  white-space: nowrap;
  -webkit-overflow-scrolling: touch;
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
  box-sizing: border-box;
  font-size: 0;
  padding: 2px 2px 8px;
}
#wemd .wx-gallery-track::-webkit-scrollbar {
  display: none;
}
#wemd .wx-gallery-slide {
  display: inline-block;
  width: 86%;
  vertical-align: top;
  margin-right: 12px;
  scroll-snap-align: start;
  white-space: normal;
  box-sizing: border-box;
  font-size: 14px;
}
#wemd .wx-gallery-slide:last-child { margin-right: 0; }
#wemd .wx-gallery-card {
  display: block;
  width: 100%;
  border-radius: 10px;
  border: 1px solid #e7e5df;
  background: #faf9f6;
  overflow: hidden;
  box-sizing: border-box;
}
#wemd .wx-gallery-media {
  display: block;
  width: 100%;
  line-height: 0;
  background: #f2f1ed;
  overflow: hidden;
}
#wemd .wx-gallery-media img {
  width: 100%;
  display: block;
  margin: 0;
  border-radius: 0;
  box-shadow: none;
}
#wemd .wx-gallery-meta {
  padding: 10px 12px;
  font-size: 12.5px;
  line-height: 1.55;
  color: #5c5b55;
  text-align: left;
  border-top: 1px solid #eceae4;
}
#wemd .wx-gallery-card--duo .wx-gallery-meta {
  padding: 8px 10px;
  font-size: 12px;
}
#wemd .wx-gallery-index {
  display: inline-block;
  margin-right: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: #eceae3;
  color: #3a3934;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  line-height: 1.5;
}
#wemd .wx-gallery-caption {
  color: #5c5b55;
}
#wemd .wx-gallery-hint {
  margin: 6px 0 0;
  text-align: center;
  font-size: 11.5px;
  color: #93928a;
  letter-spacing: 0.08em;
}
#wemd .wx-mp-card {
  margin: 22px 0;
  border-radius: 10px;
  border: 1px solid #e4e4de;
  background: #ffffff;
  overflow: hidden;
  box-sizing: border-box;
}
#wemd .wx-mp-head {
  padding: 10px 14px 6px;
  font-size: 12px;
  color: #6b6a64;
  line-height: 1.4;
}
#wemd .wx-mp-badge-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #07c160;
  margin-right: 6px;
  vertical-align: middle;
}
#wemd .wx-mp-name {
  font-weight: 600;
  color: #4b4a45;
  vertical-align: middle;
}
#wemd .wx-mp-title {
  margin: 0;
  padding: 2px 14px 10px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.45;
  color: #1f1f1d;
}
#wemd .wx-mp-cover {
  margin: 0 14px 10px;
  border-radius: 6px;
  overflow: hidden;
  line-height: 0;
  background: #f3f2ee;
}
#wemd .wx-mp-cover img {
  width: 100%;
  display: block;
  margin: 0;
  border-radius: 0;
}
#wemd .wx-mp-foot {
  padding: 8px 14px;
  border-top: 1px solid #f0efe9;
  font-size: 11.5px;
  color: #8c8b84;
}
#wemd .wx-mp-link-wrap {
  margin: 14px 0;
}
#wemd .wx-mp-link {
  color: #07c160;
  font-weight: 600;
  text-decoration: none;
  border-bottom: 1px solid rgba(7, 193, 96, 0.35);
}
#wemd .wx-compare-wrap {
  margin: 22px 0;
  border-radius: 10px;
  border: 1px solid #e5e4de;
  overflow: hidden;
  background: #ffffff;
}
#wemd .wx-compare-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  margin: 0;
}
#wemd .wx-compare-head {
  padding: 11px 12px;
  font-size: 13.5px;
  font-weight: 700;
  text-align: left;
  border-bottom: 1px solid #e5e4de;
}
#wemd .wx-compare-head--left {
  background: #f5f4f0;
  color: #3a3934;
  border-right: 1px solid #e5e4de;
}
#wemd .wx-compare-head--right {
  background: #edf5f0;
  color: #065f46;
}
#wemd .wx-compare-cell {
  padding: 10px 12px;
  font-size: 13.5px;
  line-height: 1.6;
  color: #363632;
  vertical-align: top;
  border-bottom: 1px solid #efeee8;
}
#wemd .wx-compare-cell--left {
  border-right: 1px solid #efeee8;
  background: #fcfcfa;
}
#wemd .wx-compare-cell--right {
  background: #ffffff;
}
#wemd .wx-timeline {
  margin: 22px 0;
  padding: 4px 0 4px 16px;
  border-left: 2px solid #d4d3cb;
}
#wemd .wx-timeline-item {
  margin: 0 0 16px;
  padding-bottom: 2px;
}
#wemd .wx-timeline-item--last {
  margin-bottom: 0;
}
#wemd .wx-timeline-step {
  display: inline-block;
  padding: 1px 8px;
  margin-bottom: 5px;
  border-radius: 999px;
  background: #edf5f0;
  color: #065f46;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
#wemd .wx-timeline-title {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 700;
  color: #1f1f1d;
  line-height: 1.45;
}
#wemd .wx-timeline-desc {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.65;
  color: #5c5b55;
}
#wemd .wx-fold {
  margin: 20px 0;
  border-radius: 10px;
  border: 1px solid #e5e4de;
  background: #faf9f6;
  overflow: hidden;
}
#wemd .wx-question-icon {
  display: inline-block; padding: 0 5px; margin-right: 6px;
  border: 1px solid currentColor; border-radius: 5px; font-size: 12px; line-height: 16px;
}
#wemd .wx-fold-summary {
  padding: 12px 14px;
  font-size: 14px;
  font-weight: 600;
  color: #2c2b28;
  cursor: pointer;
}
#wemd .wx-fold-body {
  padding: 0 14px 12px;
  font-size: 13.5px;
  line-height: 1.7;
  color: #4f4e48;
  border-top: 1px dashed #e5e4de;
}
#wemd .wx-follow-card {
  margin: 26px 0 12px;
  padding: 16px 18px;
  border-radius: 10px;
  border: 1px solid #e5e4de;
  background: #f7f6f2;
  text-align: center;
}
#wemd .wx-follow-kicker {
  margin: 0 0 6px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: #065f46;
}
#wemd .wx-follow-title {
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 700;
  color: #1f1f1d;
  line-height: 1.5;
}
#wemd .wx-follow-desc {
  margin: 0;
  font-size: 13px;
  color: #6b6a64;
  line-height: 1.6;
}
#wemd .wx-metrics-wrap {
  margin: 22px 0;
  border-radius: 10px;
  background: #f7f7f5;
  border: 1px solid #e6e6e0;
  overflow: hidden;
}
#wemd .wx-metrics-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  margin: 0;
}
#wemd .wx-metric-cell {
  text-align: center;
  padding: 16px 10px;
  border: 0;
  border-right: 1px solid #e6e6e0;
  background: transparent;
  vertical-align: top;
}
#wemd .wx-metric-cell:last-child { border-right: 0; }
#wemd .wx-metric-value {
  font-size: 20px;
  font-weight: 800;
  line-height: 1.25;
  color: #065f46;
  margin-bottom: 4px;
}
#wemd .wx-metric-label {
  font-size: 12px;
  font-weight: 600;
  color: #363632;
}
#wemd .wx-metric-note {
  font-size: 11px;
  color: #7a7a72;
  margin-top: 2px;
}
#wemd .callout-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
#wemd .callout-icon {
  font-size: 13px;
  line-height: 1;
}
#wemd .wx-colophon {
  margin: 36px 0 10px;
  text-align: center;
}
#wemd .wx-colophon-line {
  display: inline-block;
  width: 36px;
  height: 1px;
  background: #d1d1c8;
  vertical-align: middle;
}
#wemd .wx-colophon-mark {
  display: inline-block;
  margin: 0 12px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.22em;
  color: #8a8a82;
  vertical-align: middle;
}
#wemd .wx-diagram-block {
  margin: 22px 0;
  padding: 16px 14px 12px;
  background: #f9f9f7;
  border: 1px solid #e6e6e0;
  border-radius: 10px;
  text-align: center;
}
#wemd .wx-diagram-stage {
  width: 100%;
  overflow-x: auto;
  text-align: center;
}
#wemd .wx-diagram-stage svg {
  max-width: 100%;
  height: auto;
  display: inline-block;
}
#wemd .wx-diagram-image {
  display: block;
  width: 100%;
  max-width: 100%;
  height: auto;
  margin: 0 auto;
  border-radius: 6px;
}
#wemd .wx-diagram-caption {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: #7a7a72;
  text-align: center;
}
#wemd .wx-diagram-fallback {
  margin: 0;
  padding: 10px 12px;
  background: #f2f2ee;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.55;
  color: #5f5f58;
  text-align: left;
  white-space: pre-wrap;
  overflow-x: auto;
}
`

function buildEditorialTheme(p: EditorialPalette): EditorialThemeTemplate {
  const css = `/* ====== ${p.name} · Dashy 刊物级公众号样式 ====== */
#wemd {
  font-family: ${p.fontFamily};
  font-size: 16px;
  line-height: ${p.lineHeight};
  letter-spacing: ${p.letterSpacing};
  color: ${p.body};
  background: ${p.paper};
  padding: 20px 14px 36px;
  word-break: break-word;
  overflow-wrap: break-word;
  text-align: left;
}
#wemd p {
  margin: 0 0 18px;
  font-size: 16px;
  line-height: ${p.lineHeight};
  letter-spacing: ${p.letterSpacing};
  color: ${p.body};
}
#wemd p.lead-paragraph {
  font-size: 15px;
  line-height: 1.85;
  color: ${p.muted};
  padding: 14px 16px;
  margin: 6px 0 24px;
  background: ${p.surface};
  border-left: 3px solid ${p.accent};
  border-radius: 0 8px 8px 0;
}
#wemd h1 {
  margin: 8px 0 24px;
  font-family: ${p.headingFont};
  font-size: 24px;
  font-weight: 800;
  line-height: 1.38;
  letter-spacing: 0.01em;
  color: ${p.ink};
}
#wemd h2 {
  margin: 34px 0 16px;
  font-family: ${p.headingFont};
  font-size: 19px;
  font-weight: 700;
  line-height: 1.45;
  color: ${p.ink};
}
#wemd h2 .prefix {
  display: inline-block;
  margin-right: 0;
}
#wemd h2.has-chapter-num .prefix {
  margin-right: 10px;
}
#wemd h2 .chapter-num {
  display: inline-block;
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.4;
  letter-spacing: 0.06em;
  color: ${p.accent};
  background: ${p.accentSoft};
  border: 1px solid ${p.accentBorder};
  border-radius: 5px;
  vertical-align: 2px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
#wemd h2 .suffix,
#wemd h1 .prefix, #wemd h1 .suffix,
#wemd h3 .prefix, #wemd h3 .suffix,
#wemd h4 .prefix, #wemd h4 .suffix {
  display: none;
}
#wemd h3 {
  margin: 24px 0 10px;
  font-family: ${p.headingFont};
  font-size: 17px;
  font-weight: 700;
  line-height: 1.5;
  color: ${p.ink};
}
#wemd h4 {
  margin: 18px 0 8px;
  font-size: 15px;
  font-weight: 700;
  color: ${p.muted};
}
#wemd ul, #wemd ol {
  margin: 12px 0 20px;
  padding-left: 22px;
  color: ${p.body};
}
#wemd ul { list-style-type: disc; }
#wemd ol { list-style-type: decimal; }
#wemd li {
  margin: 7px 0;
  line-height: ${p.lineHeight};
  color: ${p.body};
}
#wemd li.task-list-item {
  list-style-type: none;
  margin-left: -18px;
}
#wemd .task-list-status {
  display: inline-block;
  margin-right: 8px;
  color: ${p.accent};
  font-weight: 700;
}
#wemd strong {
  font-weight: 700;
  color: ${p.ink};
}
#wemd em {
  font-style: italic;
  color: ${p.muted};
}
#wemd mark.wx-highlight {
  padding: 1px 5px;
  border-radius: 4px;
  background: ${p.accentSoft};
  color: ${p.accent};
  font-weight: 600;
}
#wemd a, #wemd .wx-ext-link {
  color: ${p.accent};
  text-decoration: none;
  border-bottom: 1px solid ${p.accentBorder};
  padding-bottom: 1px;
  font-weight: 500;
}
#wemd sup.wx-footnote-ref {
  font-size: 11px;
  font-weight: 700;
  color: ${p.accent};
  margin-left: 2px;
  vertical-align: super;
}
#wemd blockquote, #wemd .multiquote-1 {
  margin: 22px 0;
  padding: 15px 18px;
  background: ${p.surface};
  border-left: 3px solid ${p.accent};
  border-radius: 0 8px 8px 0;
  color: ${p.muted};
}
#wemd blockquote p, #wemd .multiquote-1 p {
  margin: 0 0 8px;
  font-size: 15px;
  line-height: 1.8;
  color: ${p.muted};
}
#wemd blockquote p:last-child, #wemd .multiquote-1 p:last-child { margin-bottom: 0; }
#wemd blockquote.callout {
  margin: 22px 0;
  padding: 15px 18px;
  border-radius: 8px;
  border: 1px solid ${p.hairline};
  border-left: 4px solid ${p.accent};
  background: ${p.surface};
}
#wemd blockquote.callout p {
  color: ${p.body};
  font-size: 15px;
  line-height: 1.78;
}
#wemd blockquote.callout .callout-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: ${p.accent};
}
#wemd blockquote.callout-summary {
  background: ${p.accentSoft};
  border-color: ${p.accentBorder};
  border-left-color: ${p.accent};
}
#wemd blockquote.callout-tip {
  background: #edf7f2;
  border-color: #c8e6d8;
  border-left-color: #065f46;
}
#wemd blockquote.callout-tip .callout-title { color: #065f46; }
#wemd blockquote.callout-important {
  background: ${p.accentSoft};
  border-color: ${p.accentBorder};
  border-left-color: ${p.accent};
}
#wemd blockquote.callout-warning {
  background: #fdf6e9;
  border-color: #eed6aa;
  border-left-color: #b45309;
}
#wemd blockquote.callout-warning .callout-title { color: #92400e; }
#wemd blockquote.callout-caution {
  background: #fdf0f0;
  border-color: #efcaca;
  border-left-color: #b91c1c;
}
#wemd blockquote.callout-caution .callout-title { color: #991b1b; }
#wemd p code, #wemd li code, #wemd td code {
  padding: 2px 6px;
  margin: 0 2px;
  border-radius: 4px;
  background: ${p.surface};
  border: 1px solid ${p.hairline};
  color: ${p.accent};
  font-size: 13.5px;
  font-family: "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
  word-break: break-all;
}
${HLJS_DARK_RULES}
#wemd hr {
  margin: 30px auto;
  border: none;
  border-top: 1px solid ${p.hairline};
  width: 60%;
}
#wemd figure {
  margin: 24px 0;
  text-align: center;
}
#wemd img {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0 auto;
  border-radius: 8px;
  border: 1px solid ${p.hairline};
}
#wemd figcaption {
  margin-top: 8px;
  text-align: center;
  font-size: 12.5px;
  line-height: 1.6;
  color: ${p.muted};
}
#wemd .table-container {
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  margin: 22px 0;
}
#wemd table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
  text-align: left;
}
#wemd th {
  padding: 10px 12px;
  background: ${p.surface};
  color: ${p.ink};
  font-weight: 700;
  border-top: 2px solid ${p.ink};
  border-bottom: 1px solid ${p.hairline};
}
#wemd td {
  padding: 10px 12px;
  border-bottom: 1px solid ${p.hairline};
  color: ${p.body};
  line-height: 1.6;
}
#wemd tr:nth-child(even) td {
  background: ${p.surface};
}
#wemd .wx-gallery-duo {
  width: 100%;
  table-layout: fixed;
  border-collapse: separate;
  border-spacing: 10px 0;
  margin: 24px 0;
}
#wemd .wx-gallery-duo-cell {
  vertical-align: top;
  padding: 0;
  border: 0;
  background: transparent;
}
#wemd .wx-gallery-swipe {
  margin: 26px 0;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
}
#wemd .wx-gallery-track {
  display: block;
  width: 100%;
  max-width: 100%;
  overflow-x: scroll;
  overflow-y: hidden;
  white-space: nowrap;
  -webkit-overflow-scrolling: touch;
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
  box-sizing: border-box;
  font-size: 0;
  padding: 2px 2px 8px;
}
#wemd .wx-gallery-track::-webkit-scrollbar {
  display: none;
}
#wemd .wx-gallery-slide {
  display: inline-block;
  width: 86%;
  vertical-align: top;
  margin-right: 12px;
  scroll-snap-align: start;
  white-space: normal;
  box-sizing: border-box;
  font-size: 14px;
}
#wemd .wx-gallery-slide:last-child { margin-right: 0; }
#wemd .wx-gallery-card {
  display: block;
  width: 100%;
  border-radius: 10px;
  border: 1px solid ${p.hairline};
  background: ${p.surface};
  overflow: hidden;
  box-sizing: border-box;
}
#wemd .wx-gallery-media {
  display: block;
  width: 100%;
  line-height: 0;
  background: ${p.surface};
  overflow: hidden;
}
#wemd .wx-gallery-media img {
  width: 100%;
  display: block;
  margin: 0;
  border-radius: 0;
  box-shadow: none;
}
#wemd .wx-gallery-meta {
  padding: 10px 12px;
  font-size: 12.5px;
  line-height: 1.55;
  color: ${p.muted};
  text-align: left;
  border-top: 1px solid ${p.hairline};
}
#wemd .wx-gallery-card--duo .wx-gallery-meta {
  padding: 8px 10px;
  font-size: 12px;
}
#wemd .wx-gallery-index {
  display: inline-block;
  margin-right: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: ${p.accentSoft};
  color: ${p.accent};
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  line-height: 1.5;
}
#wemd .wx-gallery-caption {
  color: ${p.muted};
}
#wemd .wx-gallery-hint {
  margin: 6px 0 0;
  text-align: center;
  font-size: 11.5px;
  color: ${p.muted};
  letter-spacing: 0.08em;
}
#wemd .wx-mp-card {
  margin: 22px 0;
  border-radius: 10px;
  border: 1px solid ${p.hairline};
  background: ${p.bg};
  overflow: hidden;
  box-sizing: border-box;
}
#wemd .wx-mp-head {
  padding: 10px 14px 6px;
  font-size: 12px;
  color: ${p.muted};
  line-height: 1.4;
}
#wemd .wx-mp-badge-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #07c160;
  margin-right: 6px;
  vertical-align: middle;
}
#wemd .wx-mp-name {
  font-weight: 600;
  color: ${p.body};
  vertical-align: middle;
}
#wemd .wx-mp-title {
  margin: 0;
  padding: 2px 14px 10px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.45;
  color: ${p.ink};
}
#wemd .wx-mp-cover {
  margin: 0 14px 10px;
  border-radius: 6px;
  overflow: hidden;
  line-height: 0;
  background: ${p.surface};
}
#wemd .wx-mp-cover img {
  width: 100%;
  display: block;
  margin: 0;
  border-radius: 0;
}
#wemd .wx-mp-foot {
  padding: 8px 14px;
  border-top: 1px solid ${p.hairline};
  font-size: 11.5px;
  color: ${p.muted};
}
#wemd .wx-mp-link-wrap { margin: 14px 0; }
#wemd .wx-mp-link {
  color: #07c160;
  font-weight: 600;
  text-decoration: none;
  border-bottom: 1px solid rgba(7, 193, 96, 0.35);
}
#wemd .wx-compare-wrap {
  margin: 22px 0;
  border-radius: 10px;
  border: 1px solid ${p.hairline};
  overflow: hidden;
  background: ${p.bg};
}
#wemd .wx-compare-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  margin: 0;
}
#wemd .wx-compare-head {
  padding: 11px 12px;
  font-size: 13.5px;
  font-weight: 700;
  text-align: left;
  border-bottom: 1px solid ${p.hairline};
}
#wemd .wx-compare-head--left {
  background: ${p.surface};
  color: ${p.ink};
  border-right: 1px solid ${p.hairline};
}
#wemd .wx-compare-head--right {
  background: ${p.accentSoft};
  color: ${p.accent};
}
#wemd .wx-compare-cell {
  padding: 10px 12px;
  font-size: 13.5px;
  line-height: 1.6;
  color: ${p.body};
  vertical-align: top;
  border-bottom: 1px solid ${p.hairline};
}
#wemd .wx-compare-cell--left {
  border-right: 1px solid ${p.hairline};
  background: ${p.surface};
}
#wemd .wx-compare-cell--right { background: ${p.bg}; }
#wemd .wx-timeline {
  margin: 22px 0;
  padding: 4px 0 4px 16px;
  border-left: 2px solid ${p.hairline};
}
#wemd .wx-timeline-item { margin: 0 0 16px; padding-bottom: 2px; }
#wemd .wx-timeline-item--last { margin-bottom: 0; }
#wemd .wx-timeline-step {
  display: inline-block;
  padding: 1px 8px;
  margin-bottom: 5px;
  border-radius: 999px;
  background: ${p.accentSoft};
  color: ${p.accent};
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
#wemd .wx-timeline-title {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 700;
  color: ${p.ink};
  line-height: 1.45;
}
#wemd .wx-timeline-desc {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.65;
  color: ${p.muted};
}
#wemd .wx-fold {
  margin: 20px 0;
  border-radius: 10px;
  border: 1px solid ${p.hairline};
  background: ${p.surface};
  overflow: hidden;
}
#wemd .wx-fold-summary {
  padding: 12px 14px;
  font-size: 14px;
  font-weight: 600;
  color: ${p.ink};
  cursor: pointer;
}
#wemd .wx-fold-body {
  padding: 0 14px 12px;
  font-size: 13.5px;
  line-height: 1.7;
  color: ${p.body};
  border-top: 1px dashed ${p.hairline};
}
#wemd .wx-follow-card {
  margin: 26px 0 12px;
  padding: 16px 18px;
  border-radius: 10px;
  border: 1px solid ${p.hairline};
  background: ${p.surface};
  text-align: center;
}
#wemd .wx-follow-kicker {
  margin: 0 0 6px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: ${p.accent};
}
#wemd .wx-follow-title {
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 700;
  color: ${p.ink};
  line-height: 1.5;
}
#wemd .wx-follow-desc {
  margin: 0;
  font-size: 13px;
  color: ${p.muted};
  line-height: 1.6;
}
#wemd .wx-metrics-wrap {
  margin: 22px 0;
  border-radius: 10px;
  background: ${p.surface};
  border: 1px solid ${p.hairline};
  overflow: hidden;
}
#wemd .wx-metrics-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  margin: 0;
}
#wemd .wx-metric-cell {
  text-align: center;
  padding: 16px 10px;
  border: 0;
  border-right: 1px solid ${p.hairline};
  background: transparent;
  vertical-align: top;
}
#wemd .wx-metric-cell:last-child { border-right: 0; }
#wemd .wx-metric-value {
  font-size: 20px;
  font-weight: 800;
  line-height: 1.25;
  color: ${p.accent};
  margin-bottom: 4px;
}
#wemd .wx-metric-label {
  font-size: 12px;
  font-weight: 600;
  color: ${p.ink};
}
#wemd .wx-metric-note {
  font-size: 11px;
  color: ${p.muted};
  margin-top: 2px;
}
#wemd .wx-footnotes {
  margin-top: 34px;
  padding: 16px;
  background: ${p.surface};
  border-top: 2px solid ${p.accentBorder};
  border-radius: 8px;
}
#wemd .wx-footnotes-title {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: ${p.ink};
}
#wemd .wx-footnote-item {
  margin: 0 0 6px;
  font-size: 12px;
  line-height: 1.65;
  color: ${p.muted};
  word-break: break-all;
}
#wemd .wx-footnote-item:last-child { margin-bottom: 0; }
#wemd .wx-footnote-num { color: ${p.accent}; font-weight: 700; }
#wemd .wx-footnote-label { color: ${p.ink}; font-weight: 500; }
#wemd .wx-footnotes-url { color: ${p.muted}; }
#wemd .wx-colophon {
  margin: 38px 0 8px;
  text-align: center;
}
#wemd .wx-colophon-line {
  display: inline-block;
  width: 36px;
  height: 1px;
  background: ${p.hairline};
  vertical-align: middle;
}
#wemd .wx-colophon-mark {
  display: inline-block;
  margin: 0 12px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.22em;
  color: ${p.muted};
  vertical-align: middle;
}
${p.details}`

  return {
    id: p.id,
    name: p.name,
    desc: p.desc,
    accentColor: p.accent,
    css,
    isBuiltin: true,
    createdAt: p.order,
    updatedAt: p.order,
  }
}

export const FLAGSHIP_EDITORIAL_TEMPLATES: EditorialThemeTemplate[] = [
  buildEditorialTheme({
    id: "editorial-emerald",
    name: "编辑部专栏",
    desc: "Dashy 旗舰刊物风，暖墨呼吸字距与深翠绿章节标，深色模式友好",
    order: 1,
    accent: "#065f46",
    accentSoft: "#ecfdf5",
    accentBorder: "#a7f3d0",
    ink: "#161614",
    body: "#2b2b28",
    muted: "#62625b",
    paper: "#ffffff",
    surface: "#f8f8f6",
    hairline: "#e6e6e0",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif',
    lineHeight: 1.84,
    letterSpacing: "0.04em",
    details: `
#wemd h2 {
  padding-bottom: 10px;
  border-bottom: 1px solid #e6e6e0;
}
#wemd h3 {
  padding-left: 10px;
  border-left: 3px solid #065f46;
}
`,
  }),
  buildEditorialTheme({
    id: "latepost-ink",
    name: "晚点深度",
    desc: "商业与科技深度报道，冷静石墨灰、干练左竖线与高密度数据表",
    order: 2,
    accent: "#1d4ed8",
    accentSoft: "#eff6ff",
    accentBorder: "#bfdbfe",
    ink: "#111827",
    body: "#262b33",
    muted: "#5c6470",
    paper: "#ffffff",
    surface: "#f5f7fa",
    hairline: "#e2e6ec",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif',
    lineHeight: 1.78,
    letterSpacing: "0.025em",
    details: `
#wemd h1 {
  padding-bottom: 14px;
  border-bottom: 2px solid #111827;
}
#wemd h2 {
  padding: 2px 0 2px 12px;
  border-left: 4px solid #111827;
}
#wemd h2 .chapter-num {
  background: #111827;
  color: #ffffff;
  border-color: #111827;
}
#wemd th {
  background: #111827;
  color: #ffffff;
  border-top: 0;
}
`,
  }),
  buildEditorialTheme({
    id: "sspai-clean",
    name: "少数派评测",
    desc: "数码教程与方法论长文，克制丹红点睛、Mac 代码窗与清晰步骤卡",
    order: 3,
    accent: "#c93b3b",
    accentSoft: "#fef2f2",
    accentBorder: "#fecaca",
    ink: "#1d1d1f",
    body: "#333336",
    muted: "#6e6e73",
    paper: "#ffffff",
    surface: "#f7f7f8",
    hairline: "#e5e5ea",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif',
    lineHeight: 1.82,
    letterSpacing: "0.03em",
    details: `
#wemd h2 {
  padding: 8px 14px;
  background: #f7f7f8;
  border-left: 4px solid #c93b3b;
  border-radius: 0 6px 6px 0;
}
#wemd h2 .chapter-num {
  background: #c93b3b;
  color: #ffffff;
  border-color: #c93b3b;
}
#wemd strong {
  color: #1d1d1f;
  border-bottom: 2px solid #fecaca;
}
#wemd h1 strong, #wemd h2 strong, #wemd h3 strong { border-bottom: 0; }
`,
  }),
  buildEditorialTheme({
    id: "dandu-serif",
    name: "单读人文",
    desc: "叙事专栏与城市随笔，优雅衬线刊头、疏朗行距与居中金句引文",
    order: 4,
    accent: "#7c4d3a",
    accentSoft: "#faf4ef",
    accentBorder: "#e4cfbe",
    ink: "#221e1b",
    body: "#35302b",
    muted: "#726960",
    paper: "#ffffff",
    surface: "#faf8f5",
    hairline: "#e8e2da",
    fontFamily: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
    headingFont: '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif',
    lineHeight: 1.92,
    letterSpacing: "0.055em",
    details: `
#wemd h1 {
  text-align: center;
  font-size: 25px;
  font-weight: 700;
  letter-spacing: 0.06em;
  padding-bottom: 16px;
  border-bottom: 1px solid #e8e2da;
}
#wemd h2 {
  text-align: center;
  font-size: 19px;
  letter-spacing: 0.06em;
  margin-top: 38px;
}
#wemd h2 .chapter-num {
  display: block;
  width: 34px;
  margin: 0 auto 8px;
  text-align: center;
  border-radius: 999px;
}
#wemd blockquote.multiquote-1 {
  border-left: 0;
  border-top: 1px solid #e4cfbe;
  border-bottom: 1px solid #e4cfbe;
  border-radius: 0;
  text-align: center;
  padding: 18px 20px;
}
`,
  }),
  buildEditorialTheme({
    id: "swiss-grid",
    name: "瑞士网格",
    desc: "现代极简黑白刊物，顶部细横线章节与精准网格秩序",
    order: 5,
    accent: "#18181b",
    accentSoft: "#f4f4f5",
    accentBorder: "#d4d4d8",
    ink: "#09090b",
    body: "#27272a",
    muted: "#71717a",
    paper: "#ffffff",
    surface: "#fafafa",
    hairline: "#e4e4e7",
    fontFamily: '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "PingFang SC", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "PingFang SC", sans-serif',
    lineHeight: 1.8,
    letterSpacing: "0.03em",
    details: `
#wemd h2 {
  padding-top: 14px;
  border-top: 2px solid #18181b;
  letter-spacing: 0.02em;
}
#wemd h2 .chapter-num {
  background: transparent;
  border: 0;
  padding: 0;
  font-size: 14px;
  color: #71717a;
}
#wemd mark.wx-highlight {
  background: #f4f4f5;
  color: #09090b;
  border-bottom: 2px solid #18181b;
  border-radius: 0;
}
`,
  }),
  buildEditorialTheme({
    id: "morning-photo",
    name: "晨光画报",
    desc: "游记、探店与重图叙事，温润暖棕点睛、柔和相框圆角与横滑画册",
    order: 6,
    accent: "#8a5a3c",
    accentSoft: "#fdf6ef",
    accentBorder: "#e8d2be",
    ink: "#231f1c",
    body: "#36312d",
    muted: "#746b63",
    paper: "#ffffff",
    surface: "#faf7f3",
    hairline: "#e9e2d9",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif',
    headingFont: '"Songti SC", "PingFang SC", Georgia, serif',
    lineHeight: 1.88,
    letterSpacing: "0.045em",
    details: `
#wemd img {
  border-radius: 12px;
  border: 1px solid #e9e2d9;
}
#wemd figcaption {
  font-size: 12px;
  letter-spacing: 0.04em;
  color: #8a5a3c;
}
#wemd h2 {
  padding-bottom: 8px;
  border-bottom: 1px dashed #e8d2be;
}
`,
  }),
]

export const DIVERSE_STYLE_TEMPLATES: EditorialThemeTemplate[] = [
  // ── 科技极客 (tech) ──
  buildEditorialTheme({
    id: "cyber-terminal",
    name: "赛博终端",
    desc: "极客技术与开源项目风，电光青色高亮与命令行胶囊章节",
    order: 201,
    accent: "#0891b2",
    accentSoft: "#ecfeff",
    accentBorder: "#a5f3fc",
    ink: "#0f172a",
    body: "#1e293b",
    muted: "#64748b",
    paper: "#ffffff",
    surface: "#f8fafc",
    hairline: "#e2e8f0",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif',
    headingFont: '"SFMono-Regular", Menlo, "PingFang SC", monospace',
    lineHeight: 1.8,
    letterSpacing: "0.025em",
    details: `
#wemd h2 { padding: 8px 12px; background: #0f172a; color: #f8fafc; border-left: 4px solid #06b6d4; border-radius: 6px; }
#wemd h2 .chapter-num { background: #164e63; color: #67e8f9; border-color: #0891b2; }
#wemd blockquote.multiquote-1 { background: #f0fdfa; border-left: 3px solid #0891b2; }
`,
  }),
  buildEditorialTheme({
    id: "silicon-valley",
    name: "硅谷周刊",
    desc: "现代 SaaS 与科技评论风，冷静靛蓝与利落无衬线层次",
    order: 202,
    accent: "#4f46e5",
    accentSoft: "#eef2ff",
    accentBorder: "#c7d2fe",
    ink: "#111827",
    body: "#374151",
    muted: "#6b7280",
    paper: "#ffffff",
    surface: "#f9fafb",
    hairline: "#e5e7eb",
    fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", sans-serif',
    lineHeight: 1.82,
    letterSpacing: "0.03em",
    details: `
#wemd h1 { border-bottom: 2px solid #4f46e5; padding-bottom: 12px; }
#wemd h2 { padding-left: 12px; border-left: 4px solid #4f46e5; }
#wemd mark.wx-highlight { background: #eef2ff; color: #312e81; }
`,
  }),
  buildEditorialTheme({
    id: "ai-lab-report",
    name: "AI 实验室",
    desc: "适合大模型论文拆解与技术白皮书，紫蓝学术卡片与结构化导语",
    order: 203,
    accent: "#7c3aed",
    accentSoft: "#f5f3ff",
    accentBorder: "#ddd6fe",
    ink: "#1e1b4b",
    body: "#312e81",
    muted: "#6d28d9",
    paper: "#ffffff",
    surface: "#faf5ff",
    hairline: "#ede9fe",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    lineHeight: 1.84,
    letterSpacing: "0.035em",
    details: `
#wemd h2 { border-bottom: 1px solid #ddd6fe; padding-bottom: 8px; }
#wemd p.lead-paragraph { border-left: 4px solid #7c3aed; background: #f5f3ff; }
`,
  }),
  buildEditorialTheme({
    id: "hardware-spec",
    name: "硬件评测",
    desc: "数码开箱与工业设计评测风，钛金灰搭配信号橙高反差标尺",
    order: 204,
    accent: "#ea580c",
    accentSoft: "#fff7ed",
    accentBorder: "#fed7aa",
    ink: "#18181b",
    body: "#27272a",
    muted: "#71717a",
    paper: "#ffffff",
    surface: "#fafafa",
    hairline: "#e4e4e7",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    lineHeight: 1.8,
    letterSpacing: "0.03em",
    details: `
#wemd h2 { border-top: 2px solid #18181b; padding-top: 10px; }
#wemd h2 .chapter-num { background: #ea580c; color: #ffffff; border-color: #ea580c; }
`,
  }),

  // ── 商业财经 (business) ──
  buildEditorialTheme({
    id: "wallstreet-gold",
    name: "华尔街黑金",
    desc: "高端金融与宏观投研风，深曜石标题搭配香槟金分隔线",
    order: 205,
    accent: "#a16207",
    accentSoft: "#fefce8",
    accentBorder: "#fde047",
    ink: "#1c1917",
    body: "#292524",
    muted: "#78716c",
    paper: "#ffffff",
    surface: "#fafaf9",
    hairline: "#e7e5e4",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '"Songti SC", Georgia, "PingFang SC", serif',
    lineHeight: 1.86,
    letterSpacing: "0.04em",
    details: `
#wemd h1 { border-bottom: 2px solid #a16207; padding-bottom: 12px; }
#wemd h2 { border-bottom: 1px solid #d6d3d1; padding-bottom: 8px; }
#wemd blockquote.multiquote-1 { background: #fefce8; border-left: 3px solid #a16207; }
`,
  }),
  buildEditorialTheme({
    id: "economist-red",
    name: "经济学人红",
    desc: "经典国际财经周刊风，标志性猩红顶栏与克制衬线标题",
    order: 206,
    accent: "#b91c1c",
    accentSoft: "#fef2f2",
    accentBorder: "#fecaca",
    ink: "#111827",
    body: "#1f2937",
    muted: "#6b7280",
    paper: "#ffffff",
    surface: "#f9fafb",
    hairline: "#e5e7eb",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '"Songti SC", Georgia, serif',
    lineHeight: 1.85,
    letterSpacing: "0.035em",
    details: `
#wemd h1 { border-top: 4px solid #b91c1c; padding-top: 14px; }
#wemd h2 { color: #b91c1c; border-bottom: 1px solid #fecaca; padding-bottom: 6px; }
`,
  }),
  buildEditorialTheme({
    id: "vc-memo",
    name: "创投备忘录",
    desc: "适合创始人来信、复盘与商业洞察，深海蓝与暖象牙白底",
    order: 207,
    accent: "#1d4ed8",
    accentSoft: "#eff6ff",
    accentBorder: "#bfdbfe",
    ink: "#0f172a",
    body: "#334155",
    muted: "#64748b",
    paper: "#ffffff",
    surface: "#f8fafc",
    hairline: "#e2e8f0",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    lineHeight: 1.84,
    letterSpacing: "0.035em",
    details: `
#wemd p.lead-paragraph { background: #eff6ff; border-left: 3px solid #1d4ed8; }
#wemd h2 { padding-left: 10px; border-left: 3px solid #1d4ed8; }
`,
  }),
  buildEditorialTheme({
    id: "earnings-ledger",
    name: "深度财报",
    desc: "适合财报拆解、行业数据与对比分析，深黛绿表格与清晰指标卡",
    order: 208,
    accent: "#0f766e",
    accentSoft: "#f0fdfa",
    accentBorder: "#99f6e4",
    ink: "#134e4a",
    body: "#1f2937",
    muted: "#64748b",
    paper: "#ffffff",
    surface: "#f8fafc",
    hairline: "#cbd5e1",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    lineHeight: 1.8,
    letterSpacing: "0.03em",
    details: `
#wemd h2 { background: #f0fdfa; padding: 8px 12px; border-left: 4px solid #0f766e; border-radius: 4px; }
`,
  }),

  // ── 东方美学与文化 (column) ──
  buildEditorialTheme({
    id: "song-dynasty",
    name: "宋韵美学",
    desc: "雅致天青与素宣留白，适合文化随笔、书评与慢阅读长文",
    order: 209,
    accent: "#4d7c73",
    accentSoft: "#f2f7f5",
    accentBorder: "#c5dcd6",
    ink: "#1f2a27",
    body: "#34403c",
    muted: "#70807a",
    paper: "#ffffff",
    surface: "#f7faf9",
    hairline: "#dfeae6",
    fontFamily: '"Songti SC", "STSong", "PingFang SC", serif',
    headingFont: '"Songti SC", "STSong", Georgia, serif',
    lineHeight: 1.94,
    letterSpacing: "0.06em",
    details: `
#wemd h1 { text-align: center; padding-bottom: 14px; border-bottom: 1px solid #c5dcd6; }
#wemd h2 { text-align: center; letter-spacing: 0.08em; }
`,
  }),
  buildEditorialTheme({
    id: "dunhuang-ochre",
    name: "敦煌赭石",
    desc: "取色矿物赭红与暖羊皮纸，厚重文化底蕴与历史叙事感",
    order: 210,
    accent: "#9a3412",
    accentSoft: "#fff7ed",
    accentBorder: "#fdba74",
    ink: "#291a12",
    body: "#3f2e24",
    muted: "#7c6558",
    paper: "#ffffff",
    surface: "#fdf8f3",
    hairline: "#ead9ca",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '"Songti SC", "PingFang SC", serif',
    lineHeight: 1.88,
    letterSpacing: "0.05em",
    details: `
#wemd h2 { border-bottom: 2px solid #9a3412; padding-bottom: 6px; display: inline-block; }
#wemd blockquote.multiquote-1 { background: #fdf8f3; border-left: 3px solid #9a3412; }
`,
  }),
  buildEditorialTheme({
    id: "bamboo-scroll",
    name: "竹简清雅",
    desc: "青竹苔绿与书斋感排版，适合国学、茶道、治愈与生活美学",
    order: 211,
    accent: "#3f6212",
    accentSoft: "#f7fee7",
    accentBorder: "#bef264",
    ink: "#1a2e05",
    body: "#36412c",
    muted: "#657159",
    paper: "#ffffff",
    surface: "#fafdf5",
    hairline: "#e2ecd5",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '"Songti SC", "PingFang SC", serif',
    lineHeight: 1.9,
    letterSpacing: "0.05em",
    details: `
#wemd h2 { padding-left: 12px; border-left: 3px solid #3f6212; }
`,
  }),
  buildEditorialTheme({
    id: "botanical-press",
    name: "植物标本",
    desc: "博物志与自然笔记风格，深林墨绿与博物馆铭牌式标题",
    order: 212,
    accent: "#166534",
    accentSoft: "#f0fdf4",
    accentBorder: "#bbf7d0",
    ink: "#14532d",
    body: "#2c3a30",
    muted: "#647a6b",
    paper: "#ffffff",
    surface: "#f7fcf9",
    hairline: "#dcfce7",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '"Songti SC", "PingFang SC", serif',
    lineHeight: 1.88,
    letterSpacing: "0.045em",
    details: `
#wemd h2 { border: 1px solid #bbf7d0; background: #f0fdf4; padding: 8px 14px; border-radius: 6px; }
`,
  }),

  // ── 创意视觉与生活方式 (creative) ──
  buildEditorialTheme({
    id: "bauhaus-pop",
    name: "包豪斯几何",
    desc: "红蓝黄三原色几何秩序与利落黑线，适合设计、艺术与先锋观点",
    order: 213,
    accent: "#dc2626",
    accentSoft: "#fef2f2",
    accentBorder: "#18181b",
    ink: "#09090b",
    body: "#27272a",
    muted: "#52525b",
    paper: "#ffffff",
    surface: "#fefce8",
    hairline: "#18181b",
    fontFamily: '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "PingFang SC", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "PingFang SC", sans-serif',
    lineHeight: 1.8,
    letterSpacing: "0.03em",
    details: `
#wemd h1 { border-left: 6px solid #dc2626; padding-left: 12px; }
#wemd h2 { border-bottom: 3px solid #09090b; padding-bottom: 6px; }
#wemd h2 .chapter-num { background: #2563eb; color: #ffffff; border-color: #09090b; border-radius: 0; }
`,
  }),
  buildEditorialTheme({
    id: "magazine-vogue",
    name: "时尚画报",
    desc: "高对比潮流杂志排版，玫瑰金点缀与大留白摄影画册感",
    order: 214,
    accent: "#be185d",
    accentSoft: "#fdf2f8",
    accentBorder: "#fbcfe8",
    ink: "#18181b",
    body: "#3f3f46",
    muted: "#71717a",
    paper: "#ffffff",
    surface: "#fdf2f8",
    hairline: "#f4d5e5",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '"Didot", "Songti SC", Georgia, serif',
    lineHeight: 1.88,
    letterSpacing: "0.05em",
    details: `
#wemd h1 { text-align: center; font-size: 25px; letter-spacing: 0.04em; }
#wemd h2 { text-align: center; padding: 8px 0; border-top: 1px solid #18181b; border-bottom: 1px solid #18181b; }
`,
  }),
  buildEditorialTheme({
    id: "nordic-hygge",
    name: "北欧暖木",
    desc: "燕麦暖白与陶土橘棕，温暖松弛的家居、咖啡与生活方式风格",
    order: 215,
    accent: "#c2410c",
    accentSoft: "#fff7ed",
    accentBorder: "#fed7aa",
    ink: "#292524",
    body: "#44403c",
    muted: "#78716c",
    paper: "#ffffff",
    surface: "#faf6f1",
    hairline: "#e7dfd5",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    lineHeight: 1.88,
    letterSpacing: "0.045em",
    details: `
#wemd h2 { background: #faf6f1; padding: 8px 14px; border-radius: 10px; border-left: 4px solid #c2410c; }
#wemd img { border-radius: 14px; }
`,
  }),
  buildEditorialTheme({
    id: "comic-zine",
    name: "漫画分镜",
    desc: "鲜明 2px 粗黑描边与明黄徽章，适合二次元、校园、趣味科普",
    order: 216,
    accent: "#d97706",
    accentSoft: "#fef3c7",
    accentBorder: "#18181b",
    ink: "#18181b",
    body: "#27272a",
    muted: "#52525b",
    paper: "#ffffff",
    surface: "#fffbeb",
    hairline: "#18181b",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    headingFont: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
    lineHeight: 1.82,
    letterSpacing: "0.035em",
    details: `
#wemd h2 { border: 2px solid #18181b; background: #fef3c7; padding: 8px 12px; border-radius: 8px; }
#wemd blockquote.multiquote-1 { border: 2px solid #18181b; background: #fffbeb; border-radius: 8px; }
`,
  }),
]

const EDITORIAL_ID_SET = new Set(FLAGSHIP_EDITORIAL_TEMPLATES.map(t => t.id))
const TECH_ID_SET = new Set(["cyber-terminal", "silicon-valley", "ai-lab-report", "hardware-spec"])
const BUSINESS_ID_SET = new Set(["wallstreet-gold", "economist-red", "vc-memo", "earnings-ledger"])
const CREATIVE_ID_SET = new Set([
  "lime-gazette",
  "orange-soda",
  "strawberry-milk",
  "mint-checker",
  "butter-toast",
  "blue-airmail",
  "lavender-ticket",
  "peach-scrapbook",
  "cobalt-zine",
  "retro-poster",
  "sakura-letter",
  "matcha-menu",
  "ocean-postcard",
  "grape-party",
  "sunflower-club",
  "candy-bulletin",
  "lemon",
  "sunset",
  "aurora",
  "bauhaus-pop",
  "magazine-vogue",
  "nordic-hygge",
  "comic-zine",
])

export function getTemplateCategory(id: string, isBuiltin: boolean): TemplateCategory {
  if (!isBuiltin) return "custom"
  if (id.startsWith("h5-")) return "h5"
  if (EDITORIAL_ID_SET.has(id)) return "editorial"
  if (TECH_ID_SET.has(id)) return "tech"
  if (BUSINESS_ID_SET.has(id)) return "business"
  if (CREATIVE_ID_SET.has(id)) return "creative"
  return "column"
}

const CATEGORY_ORDER: Record<TemplateCategory, number> = {
  editorial: 0,
  h5: 0.5,
  tech: 1,
  business: 2,
  column: 3,
  creative: 4,
  custom: 5,
}

const EDITORIAL_ORDER = new Map(FLAGSHIP_EDITORIAL_TEMPLATES.map((t, idx) => [t.id, idx]))

export function sortTemplatesForDisplay<T extends { id: string; isBuiltin: boolean; createdAt?: number }>(
  templates: T[],
): T[] {
  return [...templates].sort((a, b) => {
    const catA = CATEGORY_ORDER[getTemplateCategory(a.id, a.isBuiltin)]
    const catB = CATEGORY_ORDER[getTemplateCategory(b.id, b.isBuiltin)]
    if (catA !== catB) return catA - catB
    if (catA === 0) {
      return (EDITORIAL_ORDER.get(a.id) ?? 99) - (EDITORIAL_ORDER.get(b.id) ?? 99)
    }
    return (a.createdAt ?? 0) - (b.createdAt ?? 0)
  })
}
