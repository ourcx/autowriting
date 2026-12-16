export {
  FLAGSHIP_EDITORIAL_TEMPLATES,
  DIVERSE_STYLE_TEMPLATES,
  WECHAT_SEMANTIC_BASE_CSS,
  TEMPLATE_CATEGORIES,
  getTemplateCategory,
  sortTemplatesForDisplay,
  type TemplateCategory,
  type TemplateCategoryMeta,
} from "./editorialTemplates.ts"

export const DEFAULT_WECHAT_TEMPLATE_ID = "editorial-emerald"

export const CSS_BEST_PRACTICE = `/* ====== 默认样式 · 最佳实践 ====== */
#wemd {
  font-size: 16px;
  color: #000000;
  padding: 0 8px;
  line-height: 1.6;
  word-spacing: 0;
  letter-spacing: 0;
  word-break: break-word;
  word-wrap: break-word;
  text-align: left;
  font-family: Optima-Regular, Optima, PingFangSC-light, PingFangTC-light, "PingFang SC", "Microsoft YaHei", "微软雅黑", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}

#wemd p {
  font-size: 16px;
  margin: 0 0 16px;
  line-height: 26px;
  color: #000000;
}

#wemd h1,
#wemd h2,
#wemd h3,
#wemd h4,
#wemd h5,
#wemd h6 {
  margin-top: 30px;
  margin-bottom: 15px;
  padding: 0;
  font-weight: bold;
  color: #000000;
}

#wemd h1 { font-size: 24px; }
#wemd h2 { font-size: 22px; }
#wemd h3 { font-size: 20px; }
#wemd h4 { font-size: 18px; }
#wemd h5,
#wemd h6 { font-size: 16px; }

#wemd h1 .prefix,
#wemd h2 .prefix,
#wemd h3 .prefix,
#wemd h4 .prefix,
#wemd h5 .prefix,
#wemd h6 .prefix,
#wemd h1 .suffix,
#wemd h2 .suffix,
#wemd h3 .suffix,
#wemd h4 .suffix,
#wemd h5 .suffix,
#wemd h6 .suffix {
  display: none;
}

#wemd ul,
#wemd ol {
  margin-top: 8px;
  margin-bottom: 16px;
  padding-left: 25px;
  color: #000000;
}

#wemd ul { list-style-type: disc; }
#wemd ul ul { list-style-type: square; }
#wemd ol { list-style-type: decimal; }

#wemd li,
#wemd li section {
  margin-top: 5px;
  margin-bottom: 5px;
  line-height: 26px;
  text-align: left;
  color: #010101;
  font-weight: 500;
}

#wemd blockquote {
  border: none;
}

#wemd blockquote,
#wemd .multiquote-1 {
  display: block;
  font-size: 0.9em;
  overflow: auto;
  -webkit-overflow-scrolling: touch;
  border-left: 3px solid rgba(0, 0, 0, 0.4);
  background: rgba(0, 0, 0, 0.05);
  color: #6a737d;
  padding: 10px 10px 10px 20px;
  margin: 20px 0;
}

#wemd blockquote p,
#wemd .multiquote-1 p {
  margin: 0;
  color: #000000;
  line-height: 26px;
}

#wemd .multiquote-2,
#wemd .multiquote-3 {
  box-shadow: 1px 1px 10px rgba(0, 0, 0, 0.2);
  padding: 20px;
  margin: 20px 0;
}

#wemd .multiquote-3 p,
#wemd .multiquote-3 h3 {
  text-align: center;
}

#wemd .table-of-contents a {
  border: none;
  color: #000000;
  font-weight: normal;
}

#wemd a {
  text-decoration: none;
  color: #1e6bb8;
  word-wrap: break-word;
  font-weight: bold;
  border-bottom: 1px solid #1e6bb8;
}

#wemd strong {
  font-weight: bold;
  color: #000000;
}

#wemd em,
#wemd del {
  font-style: italic;
  color: #000000;
}

#wemd em strong {
  font-weight: bold;
  color: #000000;
}

#wemd u {
  text-decoration: underline;
  text-underline-offset: 0.18em;
  text-decoration-thickness: 1px;
}

#wemd hr {
  height: 1px;
  margin: 10px 0;
  border: none;
  border-top: 1px solid #000000;
}

#wemd pre {
  margin: 10px 0;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

#wemd pre.custom {
  padding: 0;
  border-radius: 6px;
  overflow: hidden;
  overflow-x: auto;
}

#wemd pre code {
  display: block;
  font-family: Operator Mono, Consolas, Monaco, Menlo, monospace;
  border-radius: 0;
  font-size: 12px;
  white-space: pre;
  min-width: max-content;
  -webkit-overflow-scrolling: touch;
}

#wemd pre code span {
  line-height: 26px;
}

#wemd p code,
#wemd li code {
  font-size: 14px;
  word-wrap: break-word;
  padding: 2px 4px;
  border-radius: 4px;
  margin: 0 2px;
  color: #1e6bb8;
  background-color: rgba(27, 31, 35, 0.05);
  font-family: Operator Mono, Consolas, Monaco, Menlo, monospace;
  word-break: break-all;
}

#wemd img {
  display: block;
  margin: 0 auto;
  max-width: 100%;
}

#wemd figure {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  margin: 10px 0;
}

#wemd figcaption {
  margin-top: 5px;
  text-align: center;
  color: #888888;
  font-size: 14px;
}

#wemd .table-container {
  overflow-x: auto;
  margin: 20px 0;
}

#wemd table {
  display: table;
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}

#wemd tbody { border: 0; }

#wemd table tr {
  border: 0;
  border-top: 1px solid #cccccc;
  background-color: #ffffff;
}

#wemd table tr:nth-child(2n) {
  background-color: #f8f8f8;
}

#wemd table tr th,
#wemd table tr td {
  min-width: 85px;
  font-size: 16px;
  border: 1px solid #cccccc;
  padding: 5px 10px;
  text-align: left;
}

#wemd table tr th {
  font-weight: bold;
  background-color: #f0f0f0;
}

#wemd .footnote-word,
#wemd .footnote-ref {
  color: #1e6bb8;
  font-weight: bold;
}

#wemd .footnote-item {
  display: flex;
}

#wemd .footnote-num {
  display: inline;
  width: 10%;
  background: none;
  font-size: 80%;
  opacity: 0.6;
  line-height: 26px;
  font-family: Optima-Regular, Optima, PingFangSC-light, PingFangTC-light, "PingFang SC", Cambria, Cochin, Georgia, Times, "Times New Roman", serif;
}

#wemd .footnote-item p {
  display: inline;
  width: 90%;
  padding: 0;
  margin: 0;
  font-size: 14px;
  line-height: 26px;
  color: #000000;
  word-break: break-all;
}

#wemd sub,
#wemd sup {
  line-height: 0;
}

#wemd .footnotes-sep::before {
  content: "参考资料";
  display: block;
}

#wemd .block-equation {
  display: block;
  text-align: center;
  overflow: auto;
  -webkit-overflow-scrolling: touch;
}

#wemd .block-equation > svg {
  max-width: 300% !important;
  -webkit-overflow-scrolling: touch;
}

#wemd .imageflow-layer1 {
  margin-top: 1em;
  margin-bottom: 0.5em;
  white-space: normal;
  border: none;
  padding: 0;
  overflow: hidden;
}

#wemd .imageflow-layer2 {
  display: flex;
  white-space: nowrap;
  width: 100%;
  overflow-x: auto;
}

#wemd .imageflow-layer3 {
  display: inline-block;
  word-wrap: break-word;
  white-space: normal;
  vertical-align: top;
  width: 80%;
  margin-right: 10px;
  flex-shrink: 0;
}

#wemd .imageflow-img {
  display: block;
  width: 100%;
  height: auto;
  max-height: 300px;
  object-fit: contain;
  border-radius: 4px;
}

#wemd .imageflow-caption {
  text-align: center;
  margin-top: 0;
  padding-top: 0;
  color: #888888;
}

#wemd .nice-suffix-juejin-container {
  margin-top: 20px !important;
}

#wemd figure a {
  display: flex;
  justify-content: center;
  align-items: center;
  border: none;
}

#wemd figure a img {
  margin: 0;
}

#wemd figure a + figcaption {
  display: flex;
  justify-content: center;
  align-items: center;
  width: 100%;
  margin-top: -35px;
  background: rgba(0, 0, 0, 0.7);
  color: #ffffff;
  line-height: 35px;
  z-index: 20;
}

#wemd .callout {
  margin: 24px 0;
  padding: 18px 20px;
  border-radius: 16px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  box-shadow: 0 12px 25px rgba(15, 23, 42, 0.08);
}

#wemd .callout-title {
  font-weight: 600;
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 0;
  letter-spacing: 0.05em;
}

#wemd .callout-icon {
  margin-right: 8px;
  font-size: 18px;
}

#wemd .callout-note { border-left: 4px solid #6366f1; background: #f5f5ff; }
#wemd .callout-tip { border-left: 4px solid #10b981; background: #ecfdf5; }
#wemd .callout-important { border-left: 4px solid #8b5cf6; background: #f5f3ff; }
#wemd .callout-warning { border-left: 4px solid #f59e0b; background: #fffbeb; }
#wemd .callout-caution { border-left: 4px solid #ef4444; background: #fff5f5; }

#wemd .callout p {
  margin: 0;
}

#wemd .task-list-item {
  list-style: none;
  margin-left: -1.2em;
  margin-bottom: 6px;
  display: flex;
  gap: 0;
  align-items: flex-start;
}

#wemd .task-list-item input[type="checkbox"] {
  margin-top: 4px;
  margin-right: 8px;
  pointer-events: none;
}`

export const CSS_EASTERN_LETTER = `/* ====== 东方笺谱 · 现代人文长文 ====== */
#wemd {
  max-width: 677px;
  margin: 0 auto;
  padding: 24px 28px;
  color: #36322f;
  background-color: transparent;
  font-family: "Songti SC", "STSong", "Noto Serif CJK SC", SimSun, serif;
  font-size: 17px;
  line-height: 2.06;
  letter-spacing: 0.045em;
  word-break: break-word;
}

#wemd p {
  margin: 0 0 29px;
  color: #36322f;
  font-size: 17px;
  line-height: 2.06;
  text-align: justify;
  text-wrap: pretty;
}

#wemd h1,
#wemd h2,
#wemd h3,
#wemd h4,
#wemd h5,
#wemd h6 {
  text-align: left;
}

#wemd h1 {
  max-width: 7em;
  margin: 38px 0 72px auto;
  padding: 0 8px 0 0;
  border: none;
  text-align: right;
}

#wemd h1::after {
  content: "";
  display: block;
  width: 18px;
  height: 18px;
  margin: 24px 0 0 auto;
  background: #a33a2b;
}

#wemd h1 .content,
#wemd h1 {
  color: #282522;
  font-size: 32px;
  font-weight: 700;
  line-height: 1.5;
  letter-spacing: 0.18em;
  text-wrap: balance;
}

#wemd h2 {
  margin: 58px 0 30px;
  padding: 0 8px 0 0;
  border: none;
  text-align: right;
}

#wemd h2::before {
  content: "◆";
  display: block;
  margin-bottom: 8px;
  color: #a33a2b;
  font-size: 9px;
  text-align: right;
}

#wemd h2 .content,
#wemd h2 {
  color: #a33a2b;
  font-size: 21px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-wrap: balance;
}

#wemd h3 {
  margin: 40px 0 21px 2em;
}

#wemd h3 .content,
#wemd h3 {
  color: #a33a2b;
  background: transparent;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.6;
  letter-spacing: 0.1em;
  text-wrap: balance;
}

#wemd h4,
#wemd h5,
#wemd h6 {
  margin: 29px 0 14px;
  padding: 0;
  border: none;
  color: #514841;
  font-size: 16px;
  font-weight: 700;
}

#wemd h1 .prefix,
#wemd h1 .suffix,
#wemd h2 .prefix,
#wemd h2 .suffix,
#wemd h3 .prefix,
#wemd h3 .suffix,
#wemd h4 .prefix,
#wemd h4 .suffix,
#wemd h5 .prefix,
#wemd h5 .suffix,
#wemd h6 .prefix,
#wemd h6 .suffix {
  display: none;
}

#wemd blockquote,
#wemd .multiquote-1,
#wemd .multiquote-2,
#wemd .multiquote-3 {
  margin: 46px 8px;
  padding: 8px 24px;
  border: none;
  background: transparent;
}

#wemd blockquote::before,
#wemd .multiquote-1::before {
  content: "“";
  display: block;
  color: #a33a2b;
  font-size: 42px;
  line-height: 0.8;
  text-align: center;
}

#wemd blockquote p,
#wemd .multiquote-1 p,
#wemd .multiquote-2 p,
#wemd .multiquote-3 p {
  margin: 0;
  color: #564c45;
  font-size: 18px;
  line-height: 2;
  text-align: center;
}

#wemd .multiquote-2,
#wemd .multiquote-3,
#wemd .multiquote-1 .multiquote-1 {
  margin: 12px 0 0;
  padding: 8px 0 0;
}

#wemd .multiquote-1 .multiquote-1::before {
  display: none;
}

#wemd ul,
#wemd ol {
  margin: 22px 0 28px;
  padding-left: 25px;
  color: #a33a2b;
}

#wemd li,
#wemd li section {
  margin: 7px 0;
  color: #36322f;
  line-height: 1.88;
}

#wemd ol > li {
  padding: 3px 0 9px;
  border-bottom: 1px dotted #bfb4aa;
}

#wemd a {
  color: #8c3025;
  font-weight: 600;
  text-decoration: underline;
  text-decoration-color: #c99087;
  text-underline-offset: 0.22em;
}

#wemd strong {
  color: #272320;
  font-weight: 700;
  text-decoration: underline;
  text-decoration-color: #d9aaa2;
  text-decoration-thickness: 2px;
  text-underline-offset: 0.18em;
}

#wemd mark {
  padding: 1px 4px;
  color: #4f2822;
  background: #efd9d4;
}

#wemd hr {
  width: 8px;
  height: 8px;
  margin: 64px auto;
  border: none;
  background: #a33a2b;
}

#wemd figure {
  margin: 48px 0 54px;
  padding: 0;
  border: none;
  break-inside: avoid;
}

#wemd figure a {
  border: none;
}

#wemd img,
#wemd figure a img {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0 auto;
}

#wemd figcaption {
  margin-top: 12px;
  color: #746860;
  font-size: 12px;
  line-height: 1.8;
  letter-spacing: 0.08em;
  text-align: right;
}

#wemd p code,
#wemd li code {
  padding: 2px 6px;
  border: 1px solid #d4cbc3;
  color: #8c3025;
  background: #f1eeea;
  font-family: "SFMono-Regular", Consolas, monospace;
  font-size: 13px;
}

#wemd pre {
  margin: 32px 0;
  border: 1px solid #403a35;
  border-top: 6px solid #a33a2b;
  background: #2e2a27;
  overflow-x: auto;
}

#wemd pre code,
#wemd pre code.hljs {
  display: block;
  min-width: max-content;
  padding: 20px;
  color: #f0ece7;
  background: #2e2a27;
  font-family: "SFMono-Regular", Consolas, monospace;
  font-size: 13px;
  line-height: 1.72;
  white-space: pre;
}

#wemd pre.custom > .mac-sign {
  display: block;
  border-bottom: 1px solid #5d554e;
  background: #2e2a27;
}

#wemd .table-container {
  margin: 34px 0;
  overflow-x: auto;
}

#wemd table {
  width: 100%;
  border-collapse: collapse;
  color: #3d3732;
  background: #faf9f7;
  text-align: left;
}

#wemd table tr th,
#wemd table tr td {
  min-width: 88px;
  padding: 11px 10px;
  border: none;
  border-bottom: 1px solid #cfc6be;
  font-size: 14px;
  line-height: 1.65;
}

#wemd table tr th {
  border-top: 1px solid #5a4e46;
  border-bottom: 2px solid #5a4e46;
  color: #a33a2b;
  background: transparent;
  font-weight: 700;
}

#wemd table tr:nth-child(2n) {
  background: #f0ede9;
}

#wemd .callout {
  margin: 31px 0;
  padding: 18px 4px;
  border: none;
  border-top: 1px dotted #8f8177;
  border-bottom: 1px dotted #8f8177;
  border-radius: 0;
  color: #4a423c;
  background: transparent;
  break-inside: avoid;
}

#wemd .callout-warning,
#wemd .callout-caution {
  border-color: #a33a2b;
}

#wemd .callout-title {
  margin-bottom: 8px;
  color: #5a2d26;
  font-weight: 700;
}

#wemd .callout p {
  margin: 0;
  color: #564c45;
  font-size: 15px;
}

#wemd .footnote-word,
#wemd .footnote-ref {
  color: #a33a2b;
  font-weight: 700;
}

#wemd .footnotes-sep {
  margin-top: 52px;
  padding-top: 18px;
  border-top: 4px double #4c4640;
}

#wemd .footnote-item {
  display: flex;
  margin-top: 9px;
}

#wemd .footnote-num {
  width: 30px;
  flex-shrink: 0;
  color: #a33a2b;
}

#wemd .footnote-item p {
  margin: 0;
  color: #746860;
  font-size: 13px;
  text-align: left;
}

#wemd .block-equation {
  display: block;
  margin: 32px 0;
  padding: 19px 10px;
  border-top: 1px solid #cfc6be;
  border-bottom: 1px solid #cfc6be;
  text-align: center;
  overflow-x: auto;
}

#wemd .inline-equation {
  color: #8c3025;
}

#wemd pre.mermaid {
  padding: 20px 10px;
  border: 1px solid #c2b7ae;
  border-top: 5px solid #a33a2b;
  background: #faf9f7;
}

#wemd .task-list-item {
  display: flex;
  align-items: flex-start;
  margin-left: -1.2em;
  list-style: none;
}

#wemd .task-list-item input[type="checkbox"] {
  margin-top: 8px;
  margin-right: 8px;
  accent-color: #a33a2b;
  pointer-events: none;
}

#wemd .hljs {
  display: block;
  overflow-x: auto;
  padding: 16px;
  color: #c9d1d9;
  background: #0d1117;
}

#wemd .hljs-doctag,
#wemd .hljs-keyword,
#wemd .hljs-meta .hljs-keyword,
#wemd .hljs-template-tag,
#wemd .hljs-template-variable,
#wemd .hljs-type,
#wemd .hljs-variable.language_ {
  color: #ff7b72;
}

#wemd .hljs-title,
#wemd .hljs-title.class_,
#wemd .hljs-title.function_ {
  color: #d2a8ff;
}

#wemd .hljs-attr,
#wemd .hljs-attribute,
#wemd .hljs-literal,
#wemd .hljs-meta,
#wemd .hljs-number,
#wemd .hljs-operator,
#wemd .hljs-variable,
#wemd .hljs-selector-attr,
#wemd .hljs-selector-class,
#wemd .hljs-selector-id {
  color: #79c0ff;
}

#wemd .hljs-regexp,
#wemd .hljs-string,
#wemd .hljs-meta .hljs-string {
  color: #a5d6ff;
}

#wemd .hljs-built_in,
#wemd .hljs-symbol {
  color: #ffa657;
}

#wemd .hljs-comment,
#wemd .hljs-code,
#wemd .hljs-formula {
  color: #9198a1;
}

#wemd .hljs-name,
#wemd .hljs-quote,
#wemd .hljs-selector-tag,
#wemd .hljs-selector-pseudo {
  color: #7ee787;
}

#wemd .hljs-section {
  color: #58a6ff;
  font-weight: bold;
}

#wemd .hljs-bullet {
  color: #f2cc60;
}

#wemd .hljs-emphasis {
  color: #c9d1d9;
  font-style: italic;
}

#wemd .hljs-strong {
  color: #c9d1d9;
  font-weight: bold;
}

#wemd .hljs-addition {
  color: #aff5b4;
  background-color: #033a16;
}

#wemd .hljs-deletion {
  color: #ffdcd7;
  background-color: #67060c;
}`

export const CSS_RECEIPT_NOTE = `/* ====== 黑白小票 · 信息清单 ====== */
#wemd {
  max-width: 677px;
  margin: 0 auto;
  padding: 24px 28px;
  color: #171717;
  font-family: "Courier New", "Songti SC", "SimSun", monospace;
  font-size: 15px;
  line-height: 1.75;
  word-break: break-word;
  border-top: 4px dashed #171717;
  border-bottom: 4px dashed #171717;
}
#wemd p { margin: 16px 0; color: #262626; line-height: 1.75; text-align: left; }
#wemd h1 { margin: 32px 0 28px; padding: 14px 0; border-top: 2px dashed #171717; border-bottom: 2px dashed #171717; text-align: center; }
#wemd h1 .content { display: block; color: #000; font-size: 25px; font-weight: 900; letter-spacing: 2px; }
#wemd h2 { margin: 30px 0 18px; text-align: left; }
#wemd h2 .content { display: block; padding: 8px 10px; background: #171717; color: #fff; font-size: 18px; font-weight: 700; }
#wemd h3 { margin: 24px 0 12px; }
#wemd h3 .content { display: inline-block; padding-bottom: 3px; border-bottom: 2px solid #171717; color: #171717; font-size: 16px; font-weight: 700; }
#wemd h4 .content, #wemd h5 .content, #wemd h6 .content { color: #171717; font-size: 15px; text-decoration: underline; }
#wemd h1 .prefix, #wemd h1 .suffix, #wemd h2 .prefix, #wemd h2 .suffix,
#wemd h3 .prefix, #wemd h3 .suffix, #wemd h4 .prefix, #wemd h4 .suffix,
#wemd h5 .prefix, #wemd h5 .suffix, #wemd h6 .prefix, #wemd h6 .suffix { display: none; }
#wemd ul, #wemd ol { margin: 16px 0; padding-left: 24px; }
#wemd li { margin: 8px 0; color: #262626; }
#wemd blockquote, #wemd .multiquote-1 { margin: 22px 0; padding: 14px 16px; border: 1px dotted #171717; background: #f8f8f8; color: #333; }
#wemd .callout { margin: 22px 0; padding: 14px 16px; border: 1px dashed #171717; border-left: 4px solid #171717; background: #fafafa; }
#wemd .callout-title { margin-bottom: 7px; color: #171717; font-size: 13px; font-weight: 800; text-transform: uppercase; }
#wemd .callout p { margin: 0; }
#wemd strong { color: #000; font-weight: 800; }
#wemd mark { padding: 1px 4px; background: #e5e5e5; color: #000; }
#wemd a { color: #171717; font-weight: 700; text-decoration: underline; }
#wemd hr { margin: 26px 0; border: 0; border-top: 2px dashed #171717; }
#wemd p code, #wemd li code { padding: 2px 5px; background: #171717; color: #fff; font-family: inherit; }
#wemd pre.custom { margin: 20px 0; padding: 16px; overflow-x: auto; border: 1px solid #171717; background: #f5f5f5; }
#wemd pre code { color: #171717; font-family: "Courier New", monospace; font-size: 13px; }
#wemd figure { margin: 24px 0; text-align: center; }
#wemd img { display: block; max-width: 100%; margin: 0 auto; border: 2px solid #171717; filter: grayscale(1); }
#wemd figcaption { margin-top: 8px; color: #555; font-size: 12px; }
#wemd .table-container { margin: 22px 0; overflow-x: auto; }
#wemd table { width: 100%; border-collapse: collapse; font-size: 13px; }
#wemd th { padding: 8px; border: 1px solid #171717; background: #171717; color: #fff; text-align: left; }
#wemd td { padding: 8px; border: 1px dashed #777; color: #222; }
#wemd .task-list-item { list-style: none; margin-left: -20px; }
#wemd .task-list-status { display: inline-block; width: 20px; color: #000; font-weight: 800; }`

export const CSS_SUNSET_FILM = `/* ====== 落日胶片 · 复古叙事 ====== */
#wemd {
  max-width: 677px;
  margin: 0 auto;
  padding: 28px 30px;
  color: #5d4037;
  font-family: "Songti SC", "STSong", "Georgia", serif;
  font-size: 16px;
  line-height: 1.9;
  letter-spacing: 0.6px;
  word-break: break-word;
}
#wemd p { margin: 24px 0; color: #5d4037; line-height: 1.9; text-align: justify; }
#wemd h1 { margin: 54px 0 44px; padding: 18px 0; border-top: 4px double #b33d25; border-bottom: 1px solid #b33d25; text-align: center; }
#wemd h1 .content { color: #b33d25; font-size: 27px; font-weight: 800; letter-spacing: 3px; }
#wemd h2 { margin: 46px 0 26px; }
#wemd h2 .content { display: inline-block; padding: 8px 16px; background: #b33d25; box-shadow: 4px 4px 0 rgba(179, 61, 37, 0.18); color: #fffaf0; font-size: 19px; font-weight: 700; }
#wemd h3 { margin: 36px 0 18px; }
#wemd h3 .content { display: inline-block; padding-left: 10px; border-left: 4px solid #d98c45; color: #8d5b4c; font-size: 18px; font-weight: 700; }
#wemd h4 .content, #wemd h5 .content, #wemd h6 .content { color: #b33d25; border-bottom: 2px solid #f2c94c; font-weight: 700; }
#wemd h1 .prefix, #wemd h1 .suffix, #wemd h2 .prefix, #wemd h2 .suffix,
#wemd h3 .prefix, #wemd h3 .suffix, #wemd h4 .prefix, #wemd h4 .suffix,
#wemd h5 .prefix, #wemd h5 .suffix, #wemd h6 .prefix, #wemd h6 .suffix { display: none; }
#wemd ul, #wemd ol { margin: 20px 0; padding-left: 24px; }
#wemd li { margin: 10px 0; color: #5d4037; line-height: 1.8; }
#wemd blockquote, #wemd .multiquote-1 { margin: 28px 0; padding: 20px 22px; border: 0; background: #5d4037; color: #fff8e7; }
#wemd blockquote p, #wemd .multiquote-1 p { margin: 0; color: #fff8e7; }
#wemd .callout { margin: 26px 0; padding: 16px 18px; border-left: 4px solid #d98c45; background: #fff3df; color: #5d4037; }
#wemd .callout-warning, #wemd .callout-caution { border-left-color: #b33d25; }
#wemd .callout-title { margin-bottom: 8px; color: #b33d25; font-size: 14px; font-weight: 800; }
#wemd .callout p { margin: 0; }
#wemd strong { color: #b33d25; font-weight: 800; }
#wemd mark { padding: 1px 5px; background: #f2c94c; color: #5d4037; }
#wemd a { color: #b33d25; text-decoration: none; border-bottom: 1px solid #d98c45; }
#wemd hr { margin: 34px 0; border: 0; border-top: 1px dashed #d98c45; }
#wemd p code, #wemd li code { padding: 2px 6px; background: #f8e4ce; color: #b33d25; }
#wemd pre.custom { margin: 24px 0; padding: 18px; overflow-x: auto; background: #30231f; border-radius: 4px; }
#wemd pre code { color: #f7d9af; font-size: 13px; }
#wemd figure { margin: 32px 0; text-align: center; }
#wemd img { display: block; max-width: 100%; margin: 0 auto; border: 8px solid #fff8e7; box-shadow: 0 7px 20px rgba(93, 64, 55, 0.22); }
#wemd figcaption { margin-top: 10px; color: #8d5b4c; font-size: 13px; font-style: italic; }
#wemd .table-container { margin: 26px 0; overflow-x: auto; }
#wemd table { width: 100%; border-collapse: collapse; font-size: 14px; }
#wemd th { padding: 9px; border: 1px solid #b33d25; background: #b33d25; color: #fff8e7; }
#wemd td { padding: 9px; border: 1px solid #dfb994; color: #5d4037; }
#wemd tr:nth-child(2n) td { background: #fff3df; }
#wemd .task-list-item { list-style: none; margin-left: -20px; }
#wemd .task-list-status { display: inline-block; width: 22px; color: #b33d25; font-weight: 800; }`

export const CSS_GALLERY_STORY = `/* ====== 留白画册 · 图片故事 ====== */
#wemd {
  max-width: 677px;
  margin: 0 auto;
  padding: 36px 28px;
  color: #3a3734;
  font-family: "Songti SC", "STSong", "Noto Serif CJK SC", "SimSun", serif;
  font-size: 17px;
  line-height: 2;
  letter-spacing: 0.035em;
  word-break: break-word;
}
#wemd p { max-width: 34em; margin: 0 auto 30px; color: #3a3734; font-size: 17px; line-height: 2; text-align: left; }
#wemd h1 { max-width: 12em; margin: 58px auto 88px; text-align: center; }
#wemd h1 .content { color: #2b2927; font-size: 36px; font-weight: 700; line-height: 1.42; letter-spacing: 0.08em; }
#wemd h2 { max-width: 22em; margin: 72px auto 32px; }
#wemd h2 .content { display: block; color: #2b2927; font-size: 25px; font-weight: 700; letter-spacing: 0.06em; }
#wemd h3 { max-width: 38em; margin: 42px auto 20px; }
#wemd h3 .content { color: #80503f; font-size: 15px; font-weight: 700; letter-spacing: 0.12em; }
#wemd h4, #wemd h5, #wemd h6 { max-width: 40em; margin: 30px auto 15px; }
#wemd h4 .content, #wemd h5 .content, #wemd h6 .content { color: #625b55; font-size: 16px; font-weight: 700; }
#wemd h1 .prefix, #wemd h1 .suffix, #wemd h2 .prefix, #wemd h2 .suffix,
#wemd h3 .prefix, #wemd h3 .suffix, #wemd h4 .prefix, #wemd h4 .suffix,
#wemd h5 .prefix, #wemd h5 .suffix, #wemd h6 .prefix, #wemd h6 .suffix { display: none; }
#wemd ul, #wemd ol { max-width: 34em; margin: 24px auto 34px; padding-left: 24px; }
#wemd li { margin: 10px 0; line-height: 1.9; }
#wemd blockquote, #wemd .multiquote-1 { margin: 54px 0; padding: 36px 28px; border: 0; background: #2b2927; color: #f7f2e9; }
#wemd blockquote p, #wemd .multiquote-1 p { margin: 0 auto; color: #f7f2e9; font-size: 18px; line-height: 1.9; text-align: center; }
#wemd .callout { max-width: 34em; margin: 36px auto; padding: 20px 22px; border: 0; border-left: 3px solid #80503f; background: #f5f1eb; color: #504a45; }
#wemd .callout-title { margin-bottom: 8px; color: #80503f; font-size: 13px; font-weight: 800; letter-spacing: 0.08em; }
#wemd .callout p { margin: 0; font-size: 15px; }
#wemd strong { color: #80503f; font-weight: 700; }
#wemd mark { padding: 0 3px; background: #eadfd2; color: #3a3734; }
#wemd a { color: #80503f; text-decoration: none; border-bottom: 1px solid #bda89b; }
#wemd hr { width: 52px; margin: 64px auto; border: 0; border-top: 1px solid #9b8f86; }
#wemd figure { margin: 56px -28px; text-align: center; }
#wemd img { display: block; width: 100%; max-width: 100%; margin: 0 auto; }
#wemd figcaption { max-width: 36em; margin: 13px auto 0; color: #8b8179; font-size: 13px; letter-spacing: 0.08em; }
#wemd p code, #wemd li code { padding: 2px 5px; background: #eee9e2; color: #80503f; }
#wemd pre.custom { max-width: 40em; margin: 34px auto; padding: 18px; overflow-x: auto; background: #2b2927; }
#wemd pre code { color: #f7f2e9; font-size: 13px; }
#wemd .table-container { margin: 42px 0; overflow-x: auto; }
#wemd table { width: 100%; border-collapse: collapse; font-size: 14px; }
#wemd th, #wemd td { padding: 10px; border-bottom: 1px solid #d8d0c7; text-align: left; }
#wemd th { color: #80503f; font-weight: 700; }
#wemd tr:nth-child(2n) td { background: #f8f5f0; }
#wemd .task-list-item { list-style: none; margin-left: -20px; }
#wemd .task-list-status { display: inline-block; width: 22px; color: #80503f; font-weight: 800; }`


// 共用完整元素适配，再用每套模板的标题、边框和留白定义阅读节奏；装饰不依赖伪元素。
function readingStyle(primary: string, surface: string, ink: string): string {
  return `${CSS_BEST_PRACTICE}
#wemd { padding: 26px 22px; background: ${surface}; color: ${ink}; font-size: 16px; line-height: 1.95; }
#wemd p, #wemd li, #wemd li section { color: ${ink}; font-weight: 400; line-height: 1.95; }
#wemd p { margin: 0 0 20px; text-align: justify; }
#wemd h1 { margin: 16px 0 34px; font-size: 27px; line-height: 1.5; }
#wemd h2 { margin: 36px 0 20px; font-size: 20px; line-height: 1.6; }
#wemd h3 { margin: 26px 0 14px; font-size: 17px; }
#wemd h1, #wemd h2, #wemd h3, #wemd h4, #wemd strong, #wemd a { color: ${primary}; }
#wemd blockquote, #wemd .multiquote-1, #wemd .callout { margin: 26px 0; padding: 18px; background: #ffffff; border: 0; border-left: 2px solid ${primary}; color: ${ink}; box-shadow: none; border-radius: 0; }
#wemd blockquote p, #wemd .callout p { margin: 0; color: ${ink}; }
#wemd .callout-title { color: ${primary}; }
#wemd hr { margin: 32px 0; border: 0; border-top: 1px solid ${primary}; }
#wemd mark { background: #f4e4bf; color: ${ink}; }
#wemd img { display: block; max-width: 100%; height: auto; margin: 22px auto 10px; border-radius: 2px; }
#wemd figcaption { font-size: 12px; color: ${ink}; text-align: center; }
#wemd code, #wemd p code, #wemd li code { color: ${primary}; background: #f0f0ed; }
#wemd pre, #wemd pre.custom { padding: 16px; background: #272c30; overflow-x: auto; }
#wemd pre code { color: #f4f4f0; background: none; padding: 0; font-size: 13px; }
#wemd table { width: 100%; border-collapse: collapse; font-size: 13px; }
#wemd th { background: ${primary}; color: #ffffff; padding: 10px; border: 1px solid ${primary}; }
#wemd td { color: ${ink}; padding: 10px; border: 1px solid #deded8; }
#wemd tr:nth-child(even) td { background: #f5f5f0; }
`
}

export const CSS_MOSS_JOURNAL = `${readingStyle("#466650", "#fafbf6", "#38443b")}
#wemd h1 { font-family: "Songti SC", SimSun, serif; border-bottom: 1px solid #b9c8b5; padding-bottom: 24px; }
#wemd h2 { border-left: 4px solid #466650; padding-left: 14px; }
#wemd h3 { letter-spacing: 1px; }
#wemd blockquote { background: #edf2e7; }
#wemd hr { width: 42px; margin: 36px auto; border-top: 3px solid #b9c8b5; }
`

export const CSS_CREAM_LETTER = `${readingStyle("#976140", "#fffbf1", "#554b40")}
#wemd { font-family: "Songti SC", SimSun, Georgia, serif; border-top: 5px double #d6b894; }
#wemd h1 { text-align: center; padding: 16px 0 24px; border-bottom: 1px solid #d6b894; letter-spacing: 3px; }
#wemd h2 { text-align: center; padding: 10px 4px; border-top: 1px dashed #d6b894; border-bottom: 1px dashed #d6b894; }
#wemd blockquote { border: 1px solid #d6b894; background: #fffef9; }
#wemd img { padding: 6px; border: 1px solid #e1d3ba; box-sizing: border-box; }
`

export const CSS_BLUE_COLUMN = `${readingStyle("#284e70", "#ffffff", "#394652")}
#wemd h1 { border-top: 5px solid #284e70; padding-top: 22px; font-weight: 800; }
#wemd h2 { background: #284e70; color: #ffffff; padding: 10px 14px; font-size: 18px; }
#wemd h3 { padding-bottom: 8px; border-bottom: 1px solid #cbd9e4; }
#wemd blockquote { background: #edf3f8; border-left: 0; border-top: 2px solid #284e70; }
#wemd hr { border-color: #cbd9e4; }
`

export const CSS_ROSE_EDITION = `${readingStyle("#965569", "#fffafa", "#59474e")}
#wemd h1 { text-align: center; font-family: "Songti SC", SimSun, serif; letter-spacing: 2px; padding: 14px 0 26px; border-bottom: 3px double #cda8b4; }
#wemd h2 { text-align: center; padding: 12px; background: #f5e8ed; border-radius: 24px; font-size: 18px; }
#wemd h3 { border-bottom: 1px solid #e6cfd7; padding-bottom: 8px; }
#wemd blockquote { border: 0; background: #f5e8ed; border-radius: 4px; }
#wemd hr { width: 48px; margin: 36px auto; border-top: 2px solid #cda8b4; }
`

// 新模板单独补齐高优先级的表格、引文和代码规则，避免改变旧模板的既有效果。
function editionStyle(primary: string, surface: string, ink: string): string {
  return `${readingStyle(primary, surface, ink)}
#wemd, #wemd * { box-sizing: border-box; }
#wemd { font-family: "PingFang SC", "Microsoft YaHei", sans-serif; }
#wemd h5, #wemd h6, #wemd em, #wemd del { color: ${ink}; }
#wemd h1 .content, #wemd h2 .content, #wemd h3 .content { color: inherit; font-size: inherit; }
#wemd blockquote p, #wemd .multiquote-1 p, #wemd .multiquote-2 p, #wemd .multiquote-3 p { color: ${ink}; }
#wemd .multiquote-2, #wemd .multiquote-3 { box-shadow: none; }
#wemd table tr th { color: #ffffff; background: ${primary}; border-color: ${primary}; padding: 10px; font-size: 14px; }
#wemd table tr td { color: ${ink}; border-color: #deded8; padding: 10px; font-size: 14px; }
#wemd pre code { background: transparent; }
#wemd figcaption, #wemd .footnote-item p { color: ${ink}; }
#wemd .footnote-ref, #wemd .footnote-word, #wemd .task-list-status { color: ${primary}; }
#wemd .table-container, #wemd pre { max-width: 100%; }
`
}

export const CSS_SEASALT = `${editionStyle("#176b78", "#f7fcfc", "#344d53")}
#wemd h1 { padding: 28px 0; border-top: 1px solid #99c9cf; border-bottom: 4px solid #176b78; font-weight: 800; }
#wemd h2 { padding-bottom: 10px; border-bottom: 1px solid #99c9cf; letter-spacing: 1px; }
#wemd blockquote, #wemd .multiquote-1 { background: #e7f4f4; border-left: 0; border-top: 2px solid #176b78; }
#wemd img { border-radius: 12px 12px 0 0; }
#wemd hr { width: 60px; margin: 40px auto; border-color: #99c9cf; }
`

export const CSS_WISTERIA = `${editionStyle("#685084", "#fdfbff", "#484151")}
#wemd h1 { max-width: 10em; margin: 30px auto 48px; text-align: center; font-family: "Songti SC", SimSun, serif; font-size: 30px; letter-spacing: 2px; }
#wemd h2 { padding: 10px 0 10px 16px; border-left: 3px solid #b7a1cc; }
#wemd blockquote, #wemd .multiquote-1 { padding: 24px 18px; border: 1px solid #d9cce5; border-radius: 18px 0 18px 0; background: #f3edf8; }
#wemd strong { text-decoration: underline; text-decoration-color: #cdb9df; text-underline-offset: 4px; }
#wemd hr { width: 32px; margin: 40px auto; border-top: 3px solid #b7a1cc; }
`

export const CSS_VERMILION = `${editionStyle("#a0322b", "#fffdf8", "#443a34")}
#wemd { font-family: "Songti SC", SimSun, serif; }
#wemd h1 { margin: 24px 0 42px; padding: 20px 0; border-top: 5px solid #a0322b; border-bottom: 1px solid #a0322b; font-size: 30px; letter-spacing: 2px; }
#wemd h2 { border-left: 0; border-bottom: 3px double #bf9080; padding-bottom: 12px; }
#wemd blockquote, #wemd .multiquote-1 { background: transparent; border: 0; border-top: 1px solid #bf9080; border-bottom: 1px solid #bf9080; }
#wemd img { padding: 5px; border: 1px solid #bf9080; border-radius: 0; }
#wemd hr { width: 24px; margin: 42px auto; border-top: 5px solid #a0322b; }
`

export const CSS_LEMON = `${editionStyle("#53601d", "#fffff8", "#41472e")}
#wemd h1 { padding: 22px 18px; background: #f1f5b8; border-radius: 0 28px 0 0; font-size: 28px; }
#wemd h2 { padding: 8px 0; border-bottom: 6px solid #e0e994; }
#wemd h3 { padding-left: 12px; border-left: 3px solid #899844; }
#wemd blockquote, #wemd .multiquote-1 { background: #f6f8df; border-left: 0; border-radius: 0 16px 16px 16px; }
#wemd mark { background: #e6ef9e; color: #41472e; }
#wemd hr { border-top: 2px dashed #b5c276; }
`

export const CSS_COFFEE = `${editionStyle("#76513b", "#fcf8f2", "#50453c")}
#wemd { font-family: "Songti SC", Georgia, SimSun, serif; }
#wemd h1 { text-align: center; margin: 30px 0 48px; padding-bottom: 28px; border-bottom: 1px solid #b8a18d; letter-spacing: 2px; }
#wemd h2 { padding: 10px 14px; background: #ece2d5; border-left: 3px solid #76513b; font-size: 19px; }
#wemd blockquote, #wemd .multiquote-1 { background: transparent; border: 0; border-left: 1px solid #b8a18d; font-style: italic; }
#wemd img { padding: 8px; border: 1px solid #d9c9b6; background: #fffdf9; }
#wemd hr { width: 80px; margin: 42px auto; border-top: 3px double #b8a18d; }
`

export const CSS_CELADON = `${editionStyle("#376b62", "#fbfdfb", "#3f504a")}
#wemd { font-family: "Songti SC", SimSun, serif; }
#wemd h1 { margin: 36px 0 54px; padding: 0 0 0 20px; border-left: 2px solid #376b62; font-size: 29px; letter-spacing: 3px; }
#wemd h2 { text-align: right; padding: 12px 0; border-bottom: 1px solid #b2c9bc; letter-spacing: 2px; }
#wemd p { margin-bottom: 26px; line-height: 2; }
#wemd blockquote, #wemd .multiquote-1 { background: #eef4ef; border: 0; padding: 26px 20px; }
#wemd blockquote p { text-align: center; }
#wemd hr { width: 36px; margin: 48px auto; border-top: 2px solid #b2c9bc; }
`

export const CSS_CITY_MAGAZINE = `${editionStyle("#25364a", "#ffffff", "#353c45")}
#wemd h1 { font-size: 34px; font-weight: 900; line-height: 1.35; margin: 20px 0 48px; padding-bottom: 24px; border-bottom: 8px solid #25364a; }
#wemd h2 { padding: 14px 0; border-top: 1px solid #25364a; border-bottom: 1px solid #25364a; font-size: 22px; }
#wemd h3 { color: #b0442b; letter-spacing: 1px; }
#wemd blockquote, #wemd .multiquote-1 { border: 0; border-left: 4px solid #b0442b; background: #f5f5f3; }
#wemd strong, #wemd a { color: #b0442b; }
#wemd img { border-radius: 0; }
#wemd figcaption { text-align: left; border-bottom: 1px solid #cdd2d8; padding: 10px 0; }
`

export const CSS_RESEARCH_BRIEF = `${editionStyle("#285e8a", "#ffffff", "#374553")}
#wemd { border-top: 6px solid #285e8a; }
#wemd h1 { font-size: 28px; padding: 12px 0 24px; border-bottom: 1px solid #b9cddd; }
#wemd h2 { padding: 12px 14px; background: #edf3f8; border-left: 4px solid #285e8a; font-size: 19px; }
#wemd h3 { padding-bottom: 8px; border-bottom: 1px dashed #b9cddd; }
#wemd blockquote, #wemd .multiquote-1 { background: #f5f8fa; border: 1px solid #b9cddd; }
#wemd ol > li { padding-bottom: 8px; border-bottom: 1px solid #e0e8ee; }
#wemd hr { border-color: #b9cddd; }
`

export const CSS_CAMPUS_DISPATCH = `${editionStyle("#b42318", "#ffffff", "#292725")}
#wemd { padding: 22px 18px 30px; border-top: 9px solid #292725; }
#wemd h1 { margin: 16px 0 38px; padding: 0 0 22px; border-bottom: 4px solid #b42318; font-size: 31px; font-weight: 900; line-height: 1.35; }
#wemd h2 { margin-top: 38px; padding: 10px 13px; background: #b42318; color: #ffffff; font-size: 19px; }
#wemd h3 { padding-bottom: 8px; border-bottom: 1px dashed #c9a09b; color: #292725; }
#wemd blockquote, #wemd .multiquote-1 { padding: 18px 20px; border: 0; border-left: 4px solid #b42318; background: #f8efed; }
#wemd .callout { border: 1px solid #dbc06b; border-left: 4px solid #dbc06b; background: #fff8d8; }
#wemd strong { color: #7f1d1d; }
#wemd mark { background: #f6df7d; color: #292725; }
#wemd hr { margin: 38px 0; border-top: 3px double #292725; }
#wemd table tr th { background: #292725; border-color: #292725; }
`

export const CSS_DATA_LEDGER = `${editionStyle("#146c64", "#f7faf9", "#23312f")}
#wemd { padding: 24px 20px 32px; border-top: 5px solid #23312f; }
#wemd h1 { margin: 18px 0 40px; padding-bottom: 22px; border-bottom: 5px solid #146c64; font-size: 30px; font-weight: 850; line-height: 1.4; }
#wemd h2 { margin-top: 38px; padding: 11px 0 11px 14px; border-left: 5px solid #146c64; border-bottom: 1px solid #b8cfca; }
#wemd h3 { color: #b34835; font-size: 16px; }
#wemd blockquote, #wemd .multiquote-1 { border: 1px solid #b8cfca; border-left: 1px solid #b8cfca; background: #ffffff; }
#wemd .callout { border: 0; border-top: 3px solid #146c64; background: #e8f3f0; }
#wemd strong { color: #0f5953; }
#wemd mark { background: #f4df88; color: #23312f; }
#wemd table { font-variant-numeric: tabular-nums; }
#wemd table tr th { background: #146c64; border-color: #146c64; }
#wemd table tr:nth-child(even) td { background: #edf5f3; }
#wemd hr { border-top: 1px solid #8eb8b1; }
`

export const CSS_ORAL_ARCHIVE = `${editionStyle("#3d6553", "#fbfcfa", "#303632")}
#wemd { padding: 30px 24px 38px; font-family: "Songti SC", SimSun, Georgia, serif; }
#wemd h1 { max-width: 13em; margin: 24px auto 52px; padding: 18px 0 22px; border-top: 1px solid #9eb4aa; border-bottom: 3px double #9eb4aa; text-align: center; font-size: 30px; line-height: 1.55; }
#wemd h2 { margin-top: 46px; padding-bottom: 10px; border-bottom: 1px solid #c9d5cf; color: #a3483d; font-size: 21px; }
#wemd h3 { color: #3d6553; font-size: 16px; }
#wemd p { margin-bottom: 24px; line-height: 2; }
#wemd blockquote, #wemd .multiquote-1 { margin: 34px 0; padding: 22px 0 22px 22px; border: 0; border-left: 2px solid #a3483d; background: transparent; }
#wemd blockquote p, #wemd .multiquote-1 p { font-size: 17px; line-height: 2; }
#wemd .callout { border: 0; background: #edf3ef; }
#wemd strong { color: #a3483d; }
#wemd img { padding: 6px; border: 1px solid #c9d5cf; border-radius: 0; background: #ffffff; }
#wemd figcaption { color: #68766f; }
#wemd hr { width: 46px; margin: 48px auto; border-top: 3px double #9eb4aa; }
`

export const CSS_FIELD_NOTES = `${editionStyle("#1f513f", "#fffdf5", "#292b29")}
#wemd { padding: 22px 18px 34px; border-left: 6px solid #e0c34f; }
#wemd h1 { margin: 12px 0 42px; padding: 22px 18px; background: #292b29; color: #ffffff; border-bottom: 6px solid #e0c34f; font-size: 29px; font-weight: 850; line-height: 1.4; }
#wemd h2 { margin-top: 40px; padding: 10px 0; border-top: 1px solid #292b29; border-bottom: 1px solid #292b29; color: #1f513f; }
#wemd h3 { padding-left: 12px; border-left: 4px solid #e0c34f; color: #292b29; }
#wemd blockquote, #wemd .multiquote-1 { border: 0; border-bottom: 2px solid #292b29; background: #f5e9a9; }
#wemd .callout { border: 1px solid #cfc8a7; border-left: 5px solid #1f513f; background: #ffffff; }
#wemd strong { padding: 0 2px; background: #f2dc75; color: #292b29; }
#wemd mark { background: #1f513f; color: #ffffff; }
#wemd table tr th { background: #292b29; border-color: #292b29; }
#wemd table tr:nth-child(even) td { background: #f8f3dc; }
#wemd hr { margin: 42px 0; border-top: 2px dashed #1f513f; }
`

// 彩色刊物共用正文适配，每款单独设计刊头、章节签、引文与照片边框。
// 装饰使用真实元素的内联兼容属性，复制到秀米和微信时不依赖伪元素。
function decorativeTemplate(
  id: string, name: string, desc: string,
  primary: string, paper: string, tint: string, accent: string, details: string,
) {
  return {
    id, name, desc, accentColor: primary, isBuiltin: true, createdAt: 0, updatedAt: 0,
    css: `${editionStyle(primary, paper, "#343633")}
#wemd { padding: 24px 20px 36px; }
#wemd h1 { margin: 12px 0 36px; padding: 24px 18px; font-size: 30px; line-height: 1.45; font-weight: 800; background: ${tint}; }
#wemd h2 { padding: 12px 16px; font-size: 20px; background: ${tint}; }
#wemd h3 { padding-bottom: 8px; border-bottom: 2px dotted ${accent}; }
#wemd blockquote, #wemd .multiquote-1, #wemd .callout { padding: 20px 18px; border: 1px solid ${accent}; background: ${tint}; }
#wemd blockquote p, #wemd .callout p { line-height: 1.9; }
#wemd strong, #wemd mark { padding: 1px 3px; color: ${primary}; background: ${tint}; }
#wemd h1 strong, #wemd h2 strong, #wemd h3 strong { color: inherit; background: transparent; padding: 0; }
#wemd a { border-color: ${accent}; }
#wemd figure { margin: 28px 0; }
#wemd img { padding: 6px; border: 1px solid ${accent}; background: #ffffff; }
#wemd figcaption { padding: 8px 12px; font-size: 12px; line-height: 1.7; }
#wemd table tr:nth-child(even) td { background: ${tint}; }
#wemd hr { margin: 36px 0; border-top: 3px dashed ${accent}; }
${details}`,
  }
}

export const DECORATIVE_STYLE_TEMPLATES = [
  decorativeTemplate("lime-gazette", "青柠小报", "荧光青柠刊头、硬边投影和小报章节签", "#354d20", "#fffff5", "#e5f5a5", "#9fb94e", `
#wemd h1 { border: 2px solid #354d20; border-radius: 0 32px 0 0; box-shadow: 5px 5px 0 #c8dc7d; letter-spacing: 1px; }
#wemd h2 { background: transparent; padding: 10px 0; border-top: 2px solid #354d20; border-bottom: 6px solid #c8dc7d; }
#wemd h2 .content { background: #e5f5a5; padding: 2px 6px; }
#wemd blockquote, #wemd .multiquote-1 { border: 1px dashed #9fb94e; border-radius: 0 18px 18px 18px; }
#wemd img { border: 2px solid #354d20; box-shadow: 4px 4px 0 #e5f5a5; }
#wemd hr { border-top: 5px double #9fb94e; }
`),
  decorativeTemplate("orange-soda", "橘子汽水", "橘黄撞海蓝、圆拱刊头和气泡引文", "#96421b", "#fffaf2", "#ffe5bd", "#de935a", `
#wemd h1 { text-align: center; padding-top: 34px; border-radius: 60px 60px 12px 12px; border-bottom: 7px solid #31808c; }
#wemd h2 { color: #286a76; background: #e4f4f5; border-radius: 24px 4px 24px 4px; border-left: 5px solid #efb069; }
#wemd blockquote, #wemd .multiquote-1 { border: 2px dotted #de935a; border-radius: 22px; background: #fff3d9; }
#wemd img { border-radius: 26px 26px 4px 4px; }
#wemd figcaption { color: #286a76; }
`),
  decorativeTemplate("strawberry-milk", "草莓牛乳", "草莓粉标签、奶油留白和圆角相册", "#9a3f5c", "#fffaf9", "#fbe0e7", "#d99bad", `
#wemd h1 { text-align: center; border-radius: 28px; border: 3px double #d99bad; font-family: "Songti SC", SimSun, serif; }
#wemd h2 { border-radius: 6px 24px 24px 6px; border-left: 6px solid #9a3f5c; }
#wemd blockquote, #wemd .multiquote-1 { background: #fff1dc; border-color: #d6b486; border-radius: 18px 0 18px 0; }
#wemd img { padding: 10px 10px 24px; border-radius: 8px; box-shadow: 0 4px 0 #fbe0e7; }
#wemd hr { border-top: 4px dotted #d99bad; }
`),
  decorativeTemplate("mint-checker", "薄荷方格", "薄荷方格刊头、笔记侧栏和细格章节", "#276458", "#f8fcf8", "#def2e9", "#9bc7b7", `
#wemd h1 { border: 1px solid #9bc7b7; background-image: linear-gradient(#c8e4d8 1px, transparent 1px), linear-gradient(90deg, #c8e4d8 1px, transparent 1px); background-size: 18px 18px; }
#wemd h1 .content { background: #f8fcf8; padding: 2px 6px; }
#wemd h2 { background: transparent; border-left: 7px solid #78aa98; border-bottom: 1px solid #9bc7b7; }
#wemd blockquote, #wemd .multiquote-1 { border-left: 5px solid #9bc7b7; border-radius: 0 16px 16px 0; }
#wemd img { padding: 8px; border: 1px dashed #78aa98; }
#wemd figcaption { background: #def2e9; }
`),
  decorativeTemplate("butter-toast", "黄油吐司", "烘焙色拱门、奶黄便签和菜单分隔", "#73532c", "#fffaf0", "#ffedb2", "#c8a46a", `
#wemd h1 { text-align: center; border-radius: 90px 90px 8px 8px; border: 2px solid #c8a46a; padding: 38px 18px 24px; font-family: Georgia, "Songti SC", serif; }
#wemd h2 { border-top: 3px double #c8a46a; border-bottom: 3px double #c8a46a; text-align: center; background: transparent; }
#wemd blockquote, #wemd .multiquote-1 { border: 0; border-bottom: 5px solid #e7c57a; border-radius: 4px 4px 20px 4px; }
#wemd img { padding: 10px; border-radius: 20px 20px 2px 2px; }
#wemd hr { border-top: 2px dotted #c8a46a; }
`),
  decorativeTemplate("blue-airmail", "蓝色航空信", "蓝红邮边、信封刊头和邮票式照片", "#315a80", "#fafcff", "#e5effa", "#9ab4cc", `
#wemd { border-top: 7px solid #315a80; border-bottom: 7px solid #b85a51; }
#wemd h1 { background: transparent; padding: 24px 0; border-bottom: 3px double #9ab4cc; letter-spacing: 2px; font-family: "Songti SC", serif; }
#wemd h2 { border-left: 4px solid #b85a51; border-radius: 0 16px 0 0; }
#wemd blockquote, #wemd .multiquote-1 { border: 1px dashed #9ab4cc; background: #fff9ee; }
#wemd img { padding: 10px; border: 3px dotted #9ab4cc; }
#wemd hr { border-top: 3px dashed #b85a51; }
`),
  decorativeTemplate("lavender-ticket", "薰衣草票根", "紫色票券、虚线裁口和圆角票根", "#664779", "#fcfaff", "#eee2f5", "#b49bc8", `
#wemd h1 { border: 2px dashed #b49bc8; border-radius: 20px; text-align: center; }
#wemd h2 { padding: 12px 18px; border-radius: 24px 0 24px 0; border-bottom: 3px solid #b49bc8; }
#wemd blockquote, #wemd .multiquote-1 { border-left: 6px double #b49bc8; border-right: 6px double #b49bc8; border-top: 0; border-bottom: 0; background: #fff7dd; }
#wemd img { border-radius: 18px; border-style: dashed; }
#wemd figcaption { color: #664779; border-bottom: 1px dashed #b49bc8; }
`),
  decorativeTemplate("peach-scrapbook", "蜜桃拼贴", "桃粉拼色、便签投影和拍立得照片", "#935348", "#fff9f3", "#f9dfcd", "#d2a18b", `
#wemd h1 { border-left: 12px solid #82a18b; border-bottom: 6px solid #d2a18b; border-radius: 0 26px 0 0; }
#wemd h2 { background: #e6eee2; color: #45694c; border-radius: 0 18px 0 18px; }
#wemd blockquote, #wemd .multiquote-1 { background: #fff0d3; border: 0; box-shadow: 4px 4px 0 #efd8c4; }
#wemd img { padding: 9px 9px 28px; box-shadow: 4px 4px 0 #efd8c4; border-radius: 0; }
#wemd hr { border-color: #82a18b; }
`),
  decorativeTemplate("cobalt-zine", "钴蓝独立刊", "钴蓝大字、酸黄重点和硬边画册", "#214baa", "#fffef8", "#e8edff", "#8da6df", `
#wemd h1 { color: #ffffff; background: #214baa; border-bottom: 9px solid #dbed77; font-size: 34px; font-weight: 900; border-radius: 0; }
#wemd h2 { background: #dbed77; border: 2px solid #214baa; box-shadow: 4px 4px 0 #214baa; }
#wemd h3 { border-bottom: 2px solid #214baa; }
#wemd blockquote, #wemd .multiquote-1 { border: 2px solid #214baa; background: #ffffff; }
#wemd img { padding: 0; border: 3px solid #214baa; border-radius: 0; }
#wemd hr { border-top: 6px solid #dbed77; }
`),
  decorativeTemplate("retro-poster", "复古海报", "砖红奶黄撞色、双线报头和粗体章节", "#963d31", "#fff7e6", "#f5dfad", "#c19268", `
#wemd { font-family: Georgia, "Songti SC", SimSun, serif; border: 1px solid #c19268; }
#wemd h1 { background: transparent; text-align: center; border-top: 6px double #963d31; border-bottom: 6px double #963d31; font-size: 32px; }
#wemd h2 { color: #fff7e6; background: #963d31; text-align: center; letter-spacing: 2px; }
#wemd blockquote, #wemd .multiquote-1 { border: 1px solid #c19268; box-shadow: 4px 4px 0 #ead0a0; }
#wemd img { padding: 6px; border: 3px double #963d31; border-radius: 0; }
#wemd hr { border-top: 4px double #963d31; }
`),
  decorativeTemplate("sakura-letter", "樱花笺", "淡樱粉与豆绿、花瓣圆角和诗笺留白", "#875365", "#fffafb", "#f7e4eb", "#d3b0bd", `
#wemd { font-family: "Songti SC", SimSun, serif; }
#wemd h1 { text-align: center; border-radius: 50px 0 50px 0; border-bottom: 3px solid #aec4aa; font-weight: 700; letter-spacing: 2px; }
#wemd h2 { text-align: center; background: transparent; padding: 16px 0; border-top: 1px solid #d3b0bd; border-bottom: 1px solid #d3b0bd; }
#wemd h3 { color: #4f7355; }
#wemd blockquote, #wemd .multiquote-1 { background: #eef3e9; border: 0; border-radius: 26px 0 26px 0; }
#wemd img { border-radius: 30px 0 30px 0; padding: 6px; }
`),
  decorativeTemplate("matcha-menu", "抹茶菜单", "抹茶绿菜单栏、奶油卡纸和票据边框", "#456338", "#fbf9ee", "#e6ecd0", "#a4b27d", `
#wemd h1 { text-align: center; border: 5px double #456338; background: #f6f0dc; letter-spacing: 3px; }
#wemd h2 { color: #fbf9ee; background: #456338; border-radius: 4px; font-size: 19px; }
#wemd h3 { border-bottom: 1px dashed #a4b27d; }
#wemd blockquote, #wemd .multiquote-1 { background: #fffdf4; border: 2px dashed #a4b27d; }
#wemd ol > li { padding-bottom: 8px; border-bottom: 1px dotted #a4b27d; }
#wemd img { border: 4px double #a4b27d; border-radius: 6px; }
`),
  decorativeTemplate("ocean-postcard", "海岛明信片", "海水蓝与珊瑚红、横纹信笺和圆拱相片", "#246b7a", "#f6fcfc", "#dff0f1", "#95bdc3", `
#wemd h1 { text-align: center; border-top: 5px solid #dc8c75; border-bottom: 5px solid #246b7a; background-image: repeating-linear-gradient(0deg, transparent 0, transparent 25px, #c8e3e5 25px, #c8e3e5 26px); }
#wemd h2 { background: transparent; color: #9c523e; border-bottom: 4px solid #f2c1a8; padding-left: 0; }
#wemd blockquote, #wemd .multiquote-1 { border-radius: 24px 24px 0 24px; border: 0; background: #e0f2ee; }
#wemd img { padding: 0; border-radius: 44px 44px 4px 4px; border: 2px solid #95bdc3; }
#wemd hr { border-top: 4px dotted #dc8c75; }
`),
  decorativeTemplate("grape-party", "葡萄派对", "葡萄紫与柠檬黄、圆点舞台和粗边标签", "#65408d", "#fcf9ff", "#eadff6", "#b69bcc", `
#wemd h1 { text-align: center; border-radius: 28px 4px 28px 4px; border: 2px solid #65408d; background-image: radial-gradient(#d0b9e5 1px, transparent 1px); background-size: 12px 12px; box-shadow: 5px 5px 0 #e8ec9c; }
#wemd h2 { background: #f0f0b9; border-radius: 30px; text-align: center; border: 1px solid #b9bd6b; }
#wemd blockquote, #wemd .multiquote-1 { border: 2px dashed #b69bcc; border-radius: 0 20px 20px 20px; }
#wemd img { border-radius: 20px 4px 20px 4px; }
#wemd hr { border-top: 5px dotted #b69bcc; }
`),
  decorativeTemplate("sunflower-club", "向日葵俱乐部", "明黄活动刊头、墨绿标签和粗虚线分隔", "#526028", "#fffdf1", "#f9edb0", "#c5ad56", `
#wemd h1 { border-radius: 0 50px 0 50px; border: 2px solid #526028; background: #f8df78; text-align: center; }
#wemd h2 { background: #e6edcf; border-left: 8px solid #526028; border-radius: 0 20px 20px 0; }
#wemd blockquote, #wemd .multiquote-1 { border: 0; border-top: 4px dotted #c5ad56; border-bottom: 4px dotted #c5ad56; }
#wemd img { border: 5px solid #f8df78; padding: 5px; border-radius: 14px; }
#wemd figcaption { color: #526028; }
`),
  decorativeTemplate("candy-bulletin", "糖果公告栏", "粉蓝黄拼色、便签章节和双层照片框", "#85465b", "#fffbf5", "#fae1e9", "#cca4b1", `
#wemd h1 { background: #fae1e9; border-top: 10px solid #a9cddc; border-bottom: 6px solid #f2d78a; border-radius: 12px 12px 0 0; }
#wemd h2 { background: #e4f1f7; color: #38697e; border: 1px solid #a9cddc; box-shadow: 4px 4px 0 #f6e3aa; border-radius: 4px; }
#wemd blockquote, #wemd .multiquote-1 { background: #fff2cc; border: 1px dashed #c6a756; border-radius: 0 20px 0 20px; }
#wemd img { padding: 8px; border: 2px solid #a9cddc; box-shadow: 4px 4px 0 #fae1e9; }
#wemd hr { border-top: 4px dashed #a9cddc; }
`),
]
