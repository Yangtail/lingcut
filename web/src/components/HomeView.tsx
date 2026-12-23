import { useEffect, useMemo, useState } from 'react';
import type { DraftSummary } from '../../../shared/types';
import {
  createDraftApi, deleteDraftApi, duplicateDraftApi, listDrafts, openDraftApi, renameDraftApi,
} from '../api';
import { useStore } from '../store';
import { SkillsManager } from './SkillsManager';
import { fetchSkills } from '../api';
import { openDemoTalkDraft } from '../utils/demoLoader';
import { IconClock, IconCopy, IconGear, IconHome, IconPencil, IconPlay, IconPlus, IconSparkles, IconTrash } from './Icons';

type TabKey = 'start' | 'drafts' | 'skills';

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
};

export function HomeView() {
  const [tab, setTab] = useState<TabKey>('start');
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  const [loadingDrafts, setLoadingDrafts] = useState(false);
  const [draftQuery, setDraftQuery] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);

  const onDemoTalk = async () => {
    if (demoBusy) return;
    setDemoBusy(true);
    try {
      await openDemoTalkDraft();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '示例载入失败');
    } finally {
      setDemoBusy(false);
    }
  };

  const enterDraft = useStore((s) => s.enterDraft);
  const settings = useStore((s) => s.settings);
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const setSkills = useStore((s) => s.setSkills);
  const showNotice = useStore((s) => s.showNotice);

  const refreshDrafts = async () => {
    setLoadingDrafts(true);
    try {
      setDrafts(await listDrafts());
    } finally {
      setLoadingDrafts(false);
    }
  };

  useEffect(() => {
    refreshDrafts();
    fetchSkills().then(setSkills).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (tab === 'drafts' || tab === 'start') refreshDrafts();
  }, [tab]);

  const onNewDraft = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const created = await createDraftApi();
      enterDraft(created.meta, created.doc);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '新建草稿失败');
    } finally {
      setCreating(false);
    }
  };

  const onOpenDraft = async (id: string) => {
    try {
      const res = await openDraftApi(id);
      const extra = res.missingPaths?.length
        ? `有 ${res.missingPaths.length} 个源素材文件在原路径找不到了（如 ${res.missingPaths[0]}），如需剪辑对应片段请重新导入素材。`
        : undefined;
      enterDraft(res.meta, res.doc, extra);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '打开草稿失败');
    }
  };

  const filteredDrafts = useMemo(() => drafts.filter((d) =>
    !draftQuery.trim() || d.name.toLowerCase().includes(draftQuery.toLowerCase())
  ), [drafts, draftQuery]);

  const renderDraftCard = (d: DraftSummary) => (
    <div key={d.id} className="draft-card-home glass-panel" data-testid={`draft-card-${d.id}`}>
      <div className="dh-cover" onClick={() => onOpenDraft(d.id)} title="点击继续剪辑">
        {d.coverUrl ? <img src={d.coverUrl} alt="" /> : (
          <div className="dh-cover-placeholder"><IconHome size={26} /><span>灵剪草稿</span></div>
        )}
        <span className="dh-duration">{d.duration.toFixed(1)}s</span>
        <div className="dh-cover-hover"><span className="dh-cover-play"><IconPlay size={18} /></span></div>
      </div>
      <div className="dh-body">
        {renaming?.id === d.id ? (
          <input
            className="dh-rename-input"
            autoFocus
            value={renaming.value}
            onChange={(e) => setRenaming({ id: d.id, value: e.target.value })}
            onBlur={async () => {
              if (renaming.value.trim()) await renameDraftApi(d.id, renaming.value);
              setRenaming(null);
              await refreshDrafts();
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          />
        ) : (
          <div className="dh-name" title={d.name} onDoubleClick={() => setRenaming({ id: d.id, value: d.name })}>{d.name}</div>
        )}
        <div className="dh-meta">{d.itemCount} 个片段 · 更新于 {fmtDate(d.updatedAt)}</div>
        <div className="dh-actions">
          {confirmDelete === d.id ? (
            <div className="inline-confirm">
              <button className="btn btn-xs btn-danger" onClick={async () => {
                await deleteDraftApi(d.id);
                setConfirmDelete(null);
                await refreshDrafts();
                showNotice('草稿已删除');
              }} data-testid={`confirm-del-${d.id}`}>确认删除</button>
              <button className="btn btn-xs btn-secondary" onClick={() => setConfirmDelete(null)}>取消</button>
            </div>
          ) : (
            <>
              <button className="btn btn-xs btn-primary-soft dh-open-btn" onClick={() => onOpenDraft(d.id)} data-testid={`open-draft-${d.id}`}>继续剪辑</button>
              <button className="icon-btn icon-btn-sm" title="重命名" onClick={() => setRenaming({ id: d.id, value: d.name })}><IconPencil size={12} /></button>
              <button className="icon-btn icon-btn-sm" title="创建副本" onClick={async () => { await duplicateDraftApi(d.id); await refreshDrafts(); }}><IconCopy size={12} /></button>
              <button className="icon-btn icon-btn-sm danger-hover" title="删除草稿" onClick={() => setConfirmDelete(d.id)}><IconTrash size={12} /></button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="home-shell" data-testid="home-view">
      <aside className="home-sidebar">
        <div className="home-brand">
          <div className="brand-icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M7 5.5v13l11-6.5-11-6.5Z" fill="white" /></svg>
          </div>
          <div>
            <div className="home-brand-name">灵剪 AI</div>
            <div className="home-brand-sub">AI 剪辑副驾</div>
          </div>
        </div>

        <nav className="home-nav">
          <button className={`home-nav-item ${tab === 'start' ? 'active' : ''}`} onClick={() => setTab('start')} data-testid="nav-start">
            <IconHome size={16} />开始创作
          </button>
          <button className={`home-nav-item ${tab === 'drafts' ? 'active' : ''}`} onClick={() => setTab('drafts')} data-testid="nav-drafts">
            <IconClock size={16} />草稿箱
            {drafts.length > 0 && <span className="nav-count">{drafts.length}</span>}
          </button>
          <button className={`home-nav-item ${tab === 'skills' ? 'active' : ''}`} onClick={() => setTab('skills')} data-testid="nav-skills">
            <IconSparkles size={16} />Skill 管理
          </button>
        </nav>

        <div className="home-sidebar-foot">
          <div className="home-model-card">
            <div className="hmc-head">
              <span className={`status-dot ${settings.provider === 'openai' ? 'dot-blue' : 'dot-green'}`} />
              <span>当前模型</span>
            </div>
            <div className="hmc-name">{settings.provider === 'demo' ? '本地模式' : settings.model || '未设置模型'}</div>
            <button className="btn btn-xs btn-secondary btn-block" onClick={() => setSettingsOpen(true)}>
              <IconGear size={12} />配置模型接口
            </button>
          </div>
        </div>
      </aside>

      <main className="home-main">
        {tab === 'start' && (
          <div className="start-page" data-testid="start-page">
            <div className="hero-block">
              <span className="hero-eyebrow">LINGCUT STUDIO</span>
              <h1>今天想剪点什么？</h1>
              <p>支持语音转文稿与自动删减建议，先审后剪，每一步都可以撤销。</p>
              <div className="hero-actions">
                <button className="hero-create-btn" onClick={onDemoTalk} disabled={demoBusy} data-testid="home-demo-talk-btn">
                  <div className="hcb-icon"><IconPlay size={26} /></div>
                  <div className="hcb-text">
                    <b>{demoBusy ? '正在载入示例…' : '载入示例'}</b>
                    <span>{demoBusy ? '请稍候' : '打开一份带文稿的演示草稿'}</span>
                  </div>
                </button>
                <button className="hero-recent-btn glass-panel" onClick={onNewDraft} disabled={creating} data-testid="home-create-draft">
                  <div className="hcb-icon recent"><IconPlus size={22} /></div>
                  <div className="hcb-text">
                    <b>新建草稿</b>
                    <span>{creating ? '正在创建…' : '导入视频或字幕文件开始剪辑'}</span>
                  </div>
                </button>
                {drafts.length > 0 && (
                  <button className="hero-recent-btn glass-panel" onClick={() => onOpenDraft(drafts[0].id)} data-testid="home-open-latest">
                    <div className="hcb-icon recent"><IconClock size={22} /></div>
                    <div className="hcb-text">
                      <b>继续上次</b>
                      <span>{drafts[0].name}</span>
                    </div>
                  </button>
                )}
              </div>
            </div>

            {drafts.length > 0 && (
              <div className="home-section">
                <div className="home-section-head">
                  <h3>最近草稿</h3>
                  <button className="btn btn-xs btn-secondary" onClick={() => setTab('drafts')}>查看全部</button>
                </div>
                <div className="drafts-grid">{drafts.slice(0, 4).map(renderDraftCard)}</div>
              </div>
            )}
          </div>
        )}

        {tab === 'drafts' && (
          <div className="drafts-page" data-testid="drafts-page">
            <div className="sm-header">
              <div>
                <h2>草稿箱</h2>
                <p>所有草稿自动保存在本机磁盘（data/drafts 目录）。点击卡片即可回到剪辑界面继续创作。</p>
              </div>
              <button className="btn btn-primary" onClick={onNewDraft} disabled={creating}><IconPlus size={14} />新建草稿</button>
            </div>
            <div className="drafts-toolbar">
              <input className="lib-search wide" placeholder="搜索草稿名称…" value={draftQuery} onChange={(e) => setDraftQuery(e.target.value)} />
              <span className="drafts-count-text">{loadingDrafts ? '加载中…' : `共 ${filteredDrafts.length} 个草稿`}</span>
            </div>
            {filteredDrafts.length === 0 ? (
              <div className="home-empty-box glass-panel">
                <p>还没有保存过草稿</p>
                <button className="btn btn-primary" onClick={onNewDraft}>新建草稿</button>
              </div>
            ) : (
              <div className="drafts-grid">{filteredDrafts.map(renderDraftCard)}</div>
            )}
          </div>
        )}

        {tab === 'skills' && <SkillsManager />}
      </main>
    </div>
  );
}
