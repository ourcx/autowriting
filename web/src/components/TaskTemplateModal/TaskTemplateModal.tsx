import { Input, Textarea } from "../FormControls/FormControls"
import Button from "../Button/Button"
import { useEffect, useState } from 'react'
import { FileText, X, Save } from 'lucide-react'
import {
  TaskTemplate,
  createNewTaskTemplate,
  saveCustomTaskTemplate,
} from '../../utils/taskTemplateStore'
import './TaskTemplateModal.css'

interface Props {
  /** 传入则为编辑模式，不传则为新建 */
  initial?: TaskTemplate
  onClose: () => void
  onSaved: (t: TaskTemplate) => void
}

export default function TaskTemplateModal({ initial, onClose, onSaved }: Props) {
  const [tmpl, setTmpl] = useState<TaskTemplate>(() =>
    initial ? { ...initial } : createNewTaskTemplate()
  )

  const set = (patch: Partial<TaskTemplate>) =>
    setTmpl(prev => ({ ...prev, ...patch }))

  const handleSave = () => {
    if (!tmpl.name.trim()) return
    const saved = { ...tmpl, updatedAt: Date.now() }
    saveCustomTaskTemplate(saved)
    onSaved(saved)
    onClose()
  }

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  return (
    <div className="ttm-overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="ttm-dialog" role="dialog" aria-modal="true" aria-label={initial ? '编辑模板' : '新建写作模板'}>
        {/* Header */}
        <div className="ttm-header">
          <div className="ttm-header-copy">
            <span className="ttm-header-badge" aria-hidden="true"><FileText size={17} /></span>
            <div>
              <h2 className="ttm-title">{initial ? '编辑模板' : '新建写作模板'}</h2>
              <p className="ttm-subtitle">配置常用写作结构与要求，在任务页一键复用</p>
            </div>
          </div>
          <Button variant="plain" className="ttm-close" onClick={onClose} aria-label="关闭模板弹窗"><X size={17} /></Button>
        </div>

        {/* Body */}
        <div className="ttm-body">
          <div className="ttm-field-row">
            <div className="ttm-field ttm-field--name">
              <label className="ttm-label">模板名称</label>
              <Input
                className="ttm-input"
                value={tmpl.name}
                onChange={e => set({ name: e.target.value })}
                placeholder="例：工具测评"
                maxLength={20}
              />
            </div>
            <div className="ttm-field ttm-field--desc">
              <label className="ttm-label">简介 <span className="ttm-opt">选填</span></label>
              <Input
                className="ttm-input"
                value={tmpl.desc}
                onChange={e => set({ desc: e.target.value })}
                placeholder="一句话描述这个模板的适用场景"
                maxLength={40}
              />
            </div>
          </div>

          <div className="ttm-field">
            <label className="ttm-label">模板内容</label>
            <p className="ttm-hint">写成 Markdown 格式，应用后会直接填入「写作任务要求」输入框</p>
            <Textarea
              className="ttm-textarea"
              value={tmpl.content}
              onChange={e => set({ content: e.target.value })}
              placeholder="# 写作任务要求&#10;&#10;## 基本信息&#10;- 文章主题：&#10;- 目标字数："
              spellCheck={false}
            />
          </div>
        </div>

        {/* Footer */}
        <div className="ttm-footer ttm-actions">
          <Button variant="plain" className="ttm-btn-cancel" onClick={onClose}>取消</Button>
          <Button variant="plain"
            className="ttm-btn-save"
            onClick={handleSave}
            disabled={!tmpl.name.trim()}
          >
            <Save size={14} />
            保存模板
          </Button>
        </div>
      </div>
    </div>
  )
}
