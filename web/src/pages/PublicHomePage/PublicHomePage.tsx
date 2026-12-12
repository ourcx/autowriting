import { useState } from "react"
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  FileText,
  Layers,
  LayoutTemplate,
  Library,
  LogIn,
  PenLine,
  Send,
  ShieldCheck,
  Sparkles,
  UserPlus,
} from "lucide-react"
import { Link } from "react-router-dom"
import Button from "../../components/Button/Button"
import "./PublicHomePage.css"

type StudioScene = "materials" | "writing" | "publish"

const WORKFLOW_STEPS = [
  { icon: Library, step: "01", label: "收素材", detail: "网页、采访与往期文章收进同一份上下文" },
  { icon: BookOpen, step: "02", label: "定选题", detail: "提炼读者痛点、核心结论与文章结构" },
  { icon: PenLine, step: "03", label: "写初稿", detail: "多版本候选稿对照、审稿与逐段修订" },
  { icon: LayoutTemplate, step: "04", label: "精排版", detail: "生成封面与手机实时阅读预览，所见即所得" },
  { icon: Send, step: "05", label: "推草稿", detail: "确认摘要与原创设置，一键写入微信草稿箱" },
]

const STUDIO_TABS: ReadonlyArray<{ id: StudioScene; label: string; hint: string }> = [
  { id: "materials", label: "素材归档", hint: "8 条引用" },
  { id: "writing", label: "双栏写稿", hint: "实时预览" },
  { id: "publish", label: "同步草稿箱", hint: "就绪" },
]

function InteractiveStudioShowcase() {
  const [scene, setScene] = useState<StudioScene>("writing")

  return (
    <div className="ph-stage" aria-label="Dashy 创作工作台交互预览">
      {/* 实景工作室底图 —— 与悬浮窗口形成层次叠加 */}
      <div className="ph-stage-backdrop" aria-hidden="true">
        <img src="/assets/ui/hero-studio.webp" alt="" loading="eager" />
        <div className="ph-stage-scrim" />
      </div>

      {/* 悬浮工作台实景窗 */}
      <div className="ph-window">
        <div className="ph-window-bar">
          <div className="ph-window-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>

          <div className="ph-window-tabs" role="tablist" aria-label="切换工作台场景">
            {STUDIO_TABS.map(tab => (
              <Button
                key={tab.id}
                variant="plain"
                role="tab"
                aria-selected={scene === tab.id}
                className={`ph-window-tab ${scene === tab.id ? "is-active" : ""}`}
                onClick={() => setScene(tab.id)}
              >
                <span>{tab.label}</span>
                <small>{tab.hint}</small>
              </Button>
            ))}
          </div>

          <div className="ph-window-status">
            <span className="ph-live-dot" aria-hidden="true" />
            <span>已自动保存</span>
          </div>
        </div>

        <div className="ph-window-body" key={scene}>
          {/* 左侧迷你导航 */}
          <aside className="ph-mini-rail" aria-hidden="true">
            <div className="ph-mini-brand">
              <span>D</span>
              <strong>Dashy</strong>
            </div>
            <div className="ph-mini-group">
              <p>本篇创作</p>
              <div className={`ph-mini-item ${scene === "materials" ? "is-active" : ""}`}>
                <Library size={13} />
                素材与摘录
              </div>
              <div className={`ph-mini-item ${scene === "writing" ? "is-active" : ""}`}>
                <PenLine size={13} />
                正文与审稿
              </div>
              <div className={`ph-mini-item ${scene === "publish" ? "is-active" : ""}`}>
                <Send size={13} />
                排版与草稿
              </div>
            </div>
            <div className="ph-mini-meta">
              <span>已引用素材</span>
              <strong>8 条来源</strong>
            </div>
          </aside>

          {/* 中央主场景区 */}
          {scene === "materials" && (
            <div className="ph-scene ph-scene--materials">
              <div className="ph-scene-head">
                <div>
                  <span className="ph-chip ph-chip--indigo">素材上下文</span>
                  <h3>城市漫步专栏 · 调研素材库</h3>
                </div>
                <span className="ph-scene-count">已去重整理</span>
              </div>
              <div className="ph-material-cards">
                <div className="ph-material-card">
                  <div className="ph-material-card-top">
                    <FileText size={14} />
                    <strong>实地步行记录 · 东山口至东湖</strong>
                    <span>采访纪要</span>
                  </div>
                  <p>记录了 4 处避开人潮的转角书店与红砖门廊，保留了具体步行耗时与光线变化细节。</p>
                </div>
                <div className="ph-material-card">
                  <div className="ph-material-card-top">
                    <BookOpen size={14} />
                    <strong>往期高转发文章 · 街区写作语气样本</strong>
                    <span>写作 DNA</span>
                  </div>
                  <p>自动提取叙事节奏与句式偏好：克制克勤、第一人称细节切入、避免空泛总结。</p>
                </div>
                <div className="ph-material-card is-highlight">
                  <div className="ph-material-card-top">
                    <Sparkles size={14} />
                    <strong>AI 结构提纲已就绪</strong>
                    <span>3 个核心段落</span>
                  </div>
                  <p>从具体街角切入 → 空间细节对比 → 可直接带走的半日路线清单。</p>
                </div>
              </div>
            </div>
          )}

          {scene === "writing" && (
            <div className="ph-scene ph-scene--writing">
              <div className="ph-editor-pane">
                <div className="ph-editor-meta">
                  <span>公众号深度长文</span>
                  <span>2,480 字 · 审稿通过</span>
                </div>
                <h3>把周末留给慢下来的街区：一条随时可以拐弯的路线</h3>
                <p>
                  周六下午从街口拐进安静的红砖巷子，前一条街还挤着排队买咖啡的人，再往前走两百米，耳边就只剩下树叶和车铃声。
                </p>
                <div className="ph-inline-cover">
                  <img src="/assets/ui/article-cover-default.webp" alt="文章配图示意" />
                  <div>
                    <strong>午后光影 · 现代书店空间</strong>
                    <span>已同步为公众号封面与正文首图</span>
                  </div>
                </div>
                <p className="ph-editor-quote">
                  好的工具不喧宾夺主，它帮你守住素材出处、修改轨迹和阅读质感。
                </p>
              </div>

              <div className="ph-preview-pane">
                <div className="ph-preview-head">
                  <span>手机排版预览</span>
                  <span className="ph-chip ph-chip--brand">已套用专栏样式</span>
                </div>
                <div className="ph-phone-card">
                  <img src="/assets/ui/article-cover-default.webp" alt="手机封面预览" />
                  <div className="ph-phone-copy">
                    <strong>把周末留给慢下来的街区</strong>
                    <span>街巷笔记 · 刚刚更新</span>
                    <p>穿过光影长廊，给周末留出一段不需要打卡的散步时间。</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {scene === "publish" && (
            <div className="ph-scene ph-scene--publish">
              <div className="ph-scene-head">
                <div>
                  <span className="ph-chip ph-chip--brand">发布前核对</span>
                  <h3>微信草稿箱同步就绪</h3>
                </div>
                <span className="ph-chip ph-chip--neutral">支持头条 / 小红书同步</span>
              </div>
              <div className="ph-publish-grid">
                <div className="ph-check-list">
                  <div className="ph-check-row">
                    <CheckCircle2 size={16} />
                    <div>
                      <strong>标题、摘要与封面图</strong>
                      <span>2.35:1 头条封面与分享图已压缩校验</span>
                    </div>
                  </div>
                  <div className="ph-check-row">
                    <CheckCircle2 size={16} />
                    <div>
                      <strong>公众号内联样式转换</strong>
                      <span>标题层级、引用块与图片留白 100% 还原</span>
                    </div>
                  </div>
                  <div className="ph-check-row">
                    <CheckCircle2 size={16} />
                    <div>
                      <strong>原创声明与留言策略</strong>
                      <span>已保存默认发布偏好，支持回执状态核对</span>
                    </div>
                  </div>
                </div>
                <div className="ph-receipt-card">
                  <div className="ph-receipt-top">
                    <span className="ph-wechat-pill">微信草稿箱</span>
                    <span className="ph-receipt-ok">已写入</span>
                  </div>
                  <strong>把周末留给慢下来的街区</strong>
                  <p>已安全写入草稿箱并记录回执，不会误触发群发。</p>
                  <div className="ph-receipt-btn">
                    去草稿箱核对发表
                    <ArrowRight size={14} />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default function PublicHomePage() {
  return (
    <div className="ph-root">
      <header className="ph-header">
        <div className="ph-header-inner">
          <Link className="ph-brand" to="/" aria-label="Dashy 首页">
            <span className="ph-brand-mark">D</span>
            <span>Dashy</span>
          </Link>

          <nav className="ph-nav" aria-label="官网导航">
            <a href="#workflow">创作链路</a>
            <a href="#craft">写作体验</a>
            <a href="#publish">多端发布</a>
          </nav>

          <div className="ph-account-actions">
            <Link className="ph-login-link" to="/login">
              <LogIn size={15} />
              登录
            </Link>
            <Link className="ph-btn ph-btn--primary" to="/register">
              <UserPlus size={15} />
              免费开始
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* ── 首屏：清爽明亮纸墨风 + 实景摄影与可交互工作台叠加 ── */}
        <section className="ph-hero" aria-labelledby="ph-title">
          <div className="ph-hero-inner">
            <div className="ph-hero-copy">
              <span className="ph-eyebrow">
                <span className="ph-eyebrow-dot" aria-hidden="true" />
                面向个人创作者的 AI 公众号写作与出版工作台
              </span>
              <h1 id="ph-title">
                把零散素材，
                <br className="ph-title-br" />
                写成<span>值得反复阅读</span>的长文
              </h1>
              <p className="ph-hero-detail">
                素材收集、提纲策划、候选稿对比、审稿润色与微信公众号排版发布，全部收敛在同一张安静、克制的创作桌面里。
              </p>
              <div className="ph-hero-actions">
                <Link className="ph-btn ph-btn--brand" to="/register">
                  开始创作第一篇
                  <ArrowRight size={16} />
                </Link>
                <Link className="ph-btn ph-btn--secondary" to="/login">
                  登录已有工作台
                </Link>
              </div>
            </div>

            <InteractiveStudioShowcase />
          </div>
        </section>

        {/* ── 五步闭环：带柔和容器的图标卡片 ── */}
        <section className="ph-workflow" id="workflow" aria-labelledby="workflow-title">
          <div className="ph-container">
            <div className="ph-section-head">
              <p className="ph-section-eyebrow">完整创作链路</p>
              <h2 id="workflow-title">写一篇文章的五件事，不必在六个工具间来回复制</h2>
              <p className="ph-section-sub">
                每一步的数据自动沿用上下文，从最初的灵感摘录到最终微信草稿箱回执，全程可追踪。
              </p>
            </div>

            <ol className="ph-workflow-grid">
              {WORKFLOW_STEPS.map(({ icon: Icon, step, label, detail }) => (
                <li className="ph-step-card" key={label}>
                  <div className="ph-step-top">
                    <span className="ph-step-icon" aria-hidden="true">
                      <Icon size={18} />
                    </span>
                    <span className="ph-step-num">{step}</span>
                  </div>
                  <h3>{label}</h3>
                  <p>{detail}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── 核心产品力：不对称图文展示，告别单调纯文字列表 ── */}
        <section className="ph-craft" id="craft" aria-labelledby="craft-title">
          <div className="ph-container ph-split">
            <div className="ph-split-copy">
              <p className="ph-section-eyebrow">写作与审稿</p>
              <h2 id="craft-title">不是盲目生成，而是有出处的深度创作</h2>
              <p className="ph-split-desc">
                Dashy 把你的长期写作风格、参考文章与本篇调研素材分层次管理，让每一版候选稿都言之有物、不飘不空。
              </p>

              <ul className="ph-feature-list">
                <li>
                  <span className="ph-feature-badge"><Layers size={15} /></span>
                  <div>
                    <strong>多版本候选稿对照与留痕</strong>
                    <p>同时对比不同切入角度，保留每一轮审稿意见与修改记录，随时回看取舍。</p>
                  </div>
                </li>
                <li>
                  <span className="ph-feature-badge"><ShieldCheck size={15} /></span>
                  <div>
                    <strong>去 AI 腔审稿与事实核查</strong>
                    <p>逐段定位套话、虚词与缺失论据，把主动权留给作者本人的判断与语气。</p>
                  </div>
                </li>
                <li>
                  <span className="ph-feature-badge"><Sparkles size={15} /></span>
                  <div>
                    <strong>写作 DNA 与个人知识库沉淀</strong>
                    <p>写得越多，Dashy 越熟悉你的常用句式、案例库与读者受众。</p>
                  </div>
                </li>
              </ul>
            </div>

            <div className="ph-craft-visual" aria-label="审稿与封面制作界面示意">
              <div className="ph-craft-photo">
                <img src="/assets/ui/article-cover-default.webp" alt="柔和光影下的阅读空间" loading="lazy" />
              </div>
              <div className="ph-craft-card">
                <div className="ph-craft-card-head">
                  <span className="ph-chip ph-chip--amber">审稿定位 · 2 处可精简</span>
                  <span className="ph-craft-score">清晰度 94</span>
                </div>
                <div className="ph-diff-row">
                  <span className="ph-diff-tag is-old">原句</span>
                  <p>值得一提的是，这种转变不仅带来了效率提升，更重要的是重塑了体验。</p>
                </div>
                <div className="ph-diff-row">
                  <span className="ph-diff-tag is-new">建议</span>
                  <p>省掉反复复制排版的半小时，作者能把精力放回第一段怎么开头。</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── 排版与发布：静物实拍 + 浮动草稿回执卡 ── */}
        <section className="ph-publish" id="publish" aria-labelledby="publish-title">
          <div className="ph-container ph-split ph-split--reverse">
            <div className="ph-publish-visual">
              <div className="ph-publish-photo">
                <img src="/assets/ui/publish-still-life.webp" alt="纸质杂志与手机排版预览实景" loading="lazy" />
              </div>
              <div className="ph-floating-receipt">
                <div className="ph-floating-receipt-head">
                  <span className="ph-wechat-dot" aria-hidden="true">微</span>
                  <div>
                    <strong>微信公众号草稿箱</strong>
                    <small>样式与图片已内联校验</small>
                  </div>
                  <span className="ph-chip ph-chip--brand">
                    <Check size={12} />
                    已同步
                  </span>
                </div>
                <div className="ph-floating-receipt-rows">
                  <div>
                    <span>排版样式</span>
                    <strong>专栏清雅主题</strong>
                  </div>
                  <div>
                    <span>多端同步</span>
                    <strong>微信 · 头条 · 小红书</strong>
                  </div>
                </div>
              </div>
            </div>

            <div className="ph-split-copy">
              <p className="ph-section-eyebrow">排版与发布</p>
              <h2 id="publish-title">写完之后，不再为格式错乱返工</h2>
              <p className="ph-split-desc">
                内置多套经真实手机验证的排版样式与自由画布，一键生成封面、检查摘要与原创设置，安全写入微信草稿箱并记录回执。
              </p>
              <div className="ph-publish-actions">
                <Link className="ph-btn ph-btn--primary" to="/register">
                  创建个人工作台
                  <ArrowRight size={16} />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* ── 收尾行动区 ── */}
        <section className="ph-final" aria-labelledby="final-title">
          <div className="ph-container">
            <div className="ph-final-card">
              <p className="ph-section-eyebrow">准备好了吗</p>
              <h2 id="final-title">下一篇好文章，从一张安静的书桌开始</h2>
              <p>连接你常用的大模型与公众号配置，几分钟内即可建立属于自己的内容生产线。</p>
              <div className="ph-final-actions">
                <Link className="ph-btn ph-btn--brand" to="/register">
                  免费注册使用
                  <ArrowRight size={16} />
                </Link>
                <Link className="ph-btn ph-btn--secondary" to="/login">
                  登录工作台
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="ph-footer">
        <div className="ph-footer-inner">
          <span className="ph-footer-brand">
            <span className="ph-brand-mark ph-brand-mark--sm" aria-hidden="true">D</span>
            Dashy
          </span>
          <a
            className="ph-footer-filing"
            href="https://beian.miit.gov.cn/"
            target="_blank"
            rel="noreferrer"
            aria-label="ICP备案信息"
          >
            粤ICP备2025430004号-2
          </a>
          <span className="ph-footer-description">AI 公众号写作与内容发布工作台</span>
        </div>
      </footer>
    </div>
  )
}
