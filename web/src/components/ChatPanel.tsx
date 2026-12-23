import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { fetchSkills, sendChat } from '../api';
import { IconArrowUp, IconBook, IconCheck, IconChevronLeft, IconClose, IconGear } from './Icons';

const QUICK_PROMPTS = [
  '粗剪去头尾',
  '在播放头切分',
  '删掉选中片段',
  '删掉选中不留空隙',
  '保留前 3 秒',
  '掐头 1 秒',
  '给选中片段加字幕：重点来了！',
  '1.5 倍速',
  '把空隙合拢',
];

export function ChatPanel() {
  const messages = useStore((s) => s.messages);
  const skills = useStore((s) => s.skills);
  const selectedIds = useStore((s) => s.selectedIds);
  const doc = useStore((s) => s.history.present);
  const draft = useStore((s) => s.draft);
  const pushMessage = useStore((s) => s.pushMessage);
  const stageDraft = useStore((s) => s.stageDraft);
  const applyDraft = useStore((s) => s.applyDraft);
  const discardDraft = useStore((s) => s.discardDraft);
  const setSelected = useStore((s) => s.setSelected);
  const setSkills = useStore((s) => s.setSkills);
  const settings = useStore((s) => s.settings);
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchSkills().then(setSkills).catch(() => undefined);
  }, [setSkills]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, sending]);

  const send = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setInput('');
    pushMessage({ role: 'user', text });
    setSending(true);
    try {
      const s = useStore.getState();
      const res = await sendChat({
        message: text,
        project: s.doc(),
        selectedIds: s.selectedIds,
        options: { magnetic: s.magnetic, playhead: s.playhead },
        settings: s.settings,
      });
      if (res.error) {
        pushMessage({ role: 'error', text: res.error });
      } else {
        pushMessage({ role: 'assistant', text: res.reply || '已收到。', skillUsed: res.skillUsed });
        if (res.actions && res.actions.length) {
          const ok = stageDraft(text, res.actions);
          if (!ok) {
            pushMessage({ role: 'assistant', text: '这份方案不会产生实际变更（目标位置可能已满足要求，或片段被锁定/长度已达边界）。' });
          }
        }
        if (res.libraryChanged) {
          window.dispatchEvent(new Event('lingcut:refresh-library'));
        }
      }
    } catch (err) {
      pushMessage({ role: 'error', text: err instanceof Error ? err.message : '网络请求失败' });
    } finally {
      setSending(false);
    }
  };

  const selectedClips = doc.items.filter((it) => selectedIds.includes(it.id));
  const selectedTotal = selectedClips.reduce((acc, it) => acc + it.duration, 0);

  return (
    <aside className="chat-panel" data-area="对话区">
      <div className="panel-header chat-header">
        <div className="panel-title">
          <div className="segment-group panel-mode-seg">
            <button className="seg-btn" onClick={() => useStore.getState().setLeftPanelMode('rough')} data-testid="left-mode-rough">文稿</button>
            <button className="seg-btn seg-active" data-testid="left-mode-chat">对话</button>
          </div>
        </div>
        <div className="skills-wrap">
          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
            <button className={`glass-pill ${skillsOpen ? 'glass-pill-active' : ''}`} onClick={() => setSkillsOpen(!skillsOpen)} title="查看当前启用的 Skill（skills/ 目录下的 Markdown）">
              <IconBook size={12} />
              Skill · {skills.length}
            </button>
            <button
              className="collapse-arrow-btn"
              onClick={() => useStore.getState().togglePanel('chat')}
              title="收起对话区为左侧窄栏（点窄条箭头可再次呼出）"
              aria-label="收起对话区为侧边栏"
              data-testid="collapse-chat-btn"
            >
              <IconChevronLeft size={15} />
            </button>
          </div>
          {skillsOpen && (
            <div className="skills-popover popover-surface">
              <div className="skills-popover-title">内置 Skill · 按需读取</div>
              {skills.map((s) => (
                <div key={s.name} className="skill-item">
                  <code>{s.name}</code>
                  <p>{s.description}</p>
                </div>
              ))}
              <button className="btn btn-sm" onClick={() => fetchSkills().then(setSkills)}>刷新目录</button>
            </div>
          )}
        </div>
      </div>

      <div className="chat-messages" ref={listRef}>
        {messages.map((m) => (
          <div key={m.id} className={`msg msg-${m.role}`}>
            <div className="msg-body">
              {m.text.split('\n').map((line, i) => (
                <p key={i}>{line || ' '}</p>
              ))}
            </div>
            {m.skillUsed && m.skillUsed.length > 0 && (
              <div className="msg-skills">
                <IconBook size={11} />
                参考了 {m.skillUsed.join('、')}
              </div>
            )}
          </div>
        ))}
        {sending && (
          <div className="msg msg-assistant">
            <div className="msg-body thinking-bubble" aria-label="模型思考中">
              <span className="t-dot" />
              <span className="t-dot" />
              <span className="t-dot" />
            </div>
          </div>
        )}
      </div>

      {draft && (
        <div className="draft-card glass-card" data-testid="draft-card">
          <div className="draft-head">
            <span className="draft-title">AI 变更预览</span>
            <span className="draft-dur">{draft.summary.durationBefore.toFixed(1)}s → <b>{draft.summary.durationAfter.toFixed(1)}s</b></span>
          </div>
          <div className="draft-stats">
            {draft.summary.addedIds.length > 0 && <span className="chip chip-add">新增 {draft.summary.addedIds.length}</span>}
            {draft.summary.removedIds.length > 0 && <span className="chip chip-del">删除 {draft.summary.removedIds.length}</span>}
            {draft.summary.changedIds.length > 0 && <span className="chip chip-mod">调整 {draft.summary.changedIds.length}</span>}
            <span className="chip chip-neutral">{draft.actions.length} 个动作</span>
          </div>
          <ul className="draft-lines">
            {draft.summary.lines.map((l, i) => <li key={i}>{l}</li>)}
          </ul>
          <div className="draft-actions">
            <button className="btn btn-primary btn-sm" onClick={applyDraft} data-testid="apply-draft">
              <IconCheck size={14} />
              应用修改
            </button>
            <button className="btn btn-sm btn-secondary" onClick={discardDraft} data-testid="discard-draft">放弃</button>
          </div>
        </div>
      )}

      <div className="chat-input-zone">
        {selectedClips.length > 0 && (
          <div className="context-chips-row">
            <span className="ctx-caption">已选 {selectedClips.length} 段 · {selectedTotal.toFixed(1)}s</span>
            <div className="sel-chips">
              {selectedClips.slice(0, 3).map((it) => (
                <span key={it.id} className="sel-chip" title={it.name}>
                  <span className="sel-chip-text">{it.text || it.name}</span>
                  <button onClick={() => setSelected(selectedIds.filter((id) => id !== it.id))} aria-label="移除引用">
                    <IconClose size={10} />
                  </button>
                </span>
              ))}
              {selectedClips.length > 3 && <span className="sel-more">+{selectedClips.length - 3}</span>}
            </div>
          </div>
        )}

        <div className="quick-prompts">
          {QUICK_PROMPTS.map((q) => (
            <button key={q} className="quick-chip" disabled={sending} onClick={() => send(q)}>
              {q}
            </button>
          ))}
        </div>

        <div className="composer">
          <textarea
            value={input}
            placeholder={settings.provider === 'demo' ? '给 AI 下指令，如“掐头1秒”…' : '描述剪辑想法，可先在时间轴选中片段…'}
            rows={2}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          <div className="composer-footer">
            <button className="composer-model-btn" onClick={() => setSettingsOpen(true)} title="切换模型与接口设置">
              <span className={`status-dot tiny ${settings.provider === 'openai' ? 'dot-blue' : 'dot-green'}`} />
              <span className="model-pill-text">{settings.provider === 'demo' ? '本地模式' : settings.model}</span>
              <IconGear size={11} />
            </button>
            <button className="send-circle" onClick={() => send()} disabled={sending || !input.trim()} aria-label="发送" title="发送（Enter）">
              <IconArrowUp size={17} />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
