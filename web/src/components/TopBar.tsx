import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { importPaths, renameDraftApi } from '../api';
import { openDemoTalkDraft } from '../utils/demoLoader';
import type { MediaAsset } from '../../../shared/types';
import { getMainTrackId } from '../../../shared/types';
import type { Action } from '../../../shared/actions';
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconChevronUp, IconFolder, IconHome, IconLayout, IconShare } from './Icons';
import type { PanelKey } from '../store';

export function TopBar() {
  const doc = useStore((s) => s.history.present);
  const commit = useStore((s) => s.commit);
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const setExportOpen = useStore((s) => s.setExportOpen);
  const showNotice = useStore((s) => s.showNotice);
  const settings = useStore((s) => s.settings);
  const draftMeta = useStore((s) => s.draftMeta);
  const saveState = useStore((s) => s.saveState);
  const layout = useStore((s) => s.layout);
  const togglePanel = useStore((s) => s.togglePanel);
  const resetLayout = useStore((s) => s.resetLayout);

  const [busy, setBusy] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const fallbackInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!viewMenuOpen) return;
    const close = () => setViewMenuOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [viewMenuOpen]);

  const onBackHome = async () => {
    await useStore.getState().saveDraftNow();
    useStore.getState().goHome();
  };

  const addAssetsToPoolAndTimeline = (assets: MediaAsset[], autoPlace: boolean) => {
    if (!assets.length) return;
    const actions: Action[] = [{ type: 'assets.add', assets }];
    let startCursor = 0;
    const mainId = getMainTrackId(doc);
    if (mainId) {
      startCursor = doc.items.filter((it) => it.track === mainId).reduce((m, it) => Math.max(m, it.start + it.duration), 0);
    }
    if (autoPlace && mainId) {
      for (const a of assets) {
        if (a.kind !== 'video') continue;
        actions.push({
          type: 'clip.add',
          item: { track: mainId, kind: 'video', assetId: a.id, name: a.name, start: startCursor, duration: a.duration, srcIn: 0, speed: 1 },
          ripple: false,
        });
        startCursor += a.duration;
      }
    }
    commit(actions);
    useStore.getState().setPreviewOverride(null);
    showNotice(`已导入 ${assets.length} 个素材${autoPlace ? '并追加到主轨末尾' : ''}`);
  };

  const onImportClick = async () => {
    try {
      if (window.lingcutDesktop?.isDesktop) {
        setBusy('正在读取文件…');
        const paths = await window.lingcutDesktop.pickMedia();
        if (!paths.length) return;
        const { assets, errors } = await importPaths(paths);
        addAssetsToPoolAndTimeline(assets, true);
        if (errors.length) showNotice(errors[0]);
      } else {
        fallbackInputRef.current?.click();
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '导入失败');
    } finally {
      setBusy(null);
    }
  };

  const onDemoTalk = async () => {
    try {
      setBusy('正在载入示例…');
      await openDemoTalkDraft();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '示例载入失败');
    } finally {
      setBusy(null);
    }
  };

  const panelItems: Array<{ key: PanelKey; label: string; collapseDir: 'left' | 'up' | 'down' }> = [
    { key: 'chat', label: '文稿粗剪面板', collapseDir: 'left' },
    { key: 'preview', label: '审片预览区', collapseDir: 'up' },
    { key: 'timeline', label: '时间轴', collapseDir: 'down' },
    { key: 'pool', label: '素材栏', collapseDir: 'left' },
  ];

  return (
    <header className="topbar">
      <button className="back-home-btn" onClick={onBackHome} title="保存当前草稿并返回首页" data-testid="back-home-btn">
        <IconHome size={15} />
        <span>首页</span>
      </button>

      <div className="draft-title-box">
        {editingName !== null ? (
          <input
            className="draft-name-input"
            autoFocus
            value={editingName}
            onChange={(e) => setEditingName(e.target.value)}
            onBlur={async () => {
              const name = editingName.trim();
              setEditingName(null);
              if (!name || !draftMeta || name === draftMeta.name) return;
              try {
                await renameDraftApi(draftMeta.id, name);
                useStore.getState().setDraftNameLocal(name);
                await useStore.getState().saveDraftNow();
              } catch { showNotice('重命名失败'); }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') setEditingName(null);
            }}
          />
        ) : (
          <span className="draft-name-text" title="点击重命名草稿" onClick={() => setEditingName(draftMeta?.name ?? doc.name)} data-testid="draft-name">
            {draftMeta?.name || doc.name}
          </span>
        )}
        <span className={`save-status st-${saveState}`}>
          {saveState === 'saving' ? '正在保存…' : saveState === 'dirty' ? '待自动保存' : '已自动保存'}
        </span>
      </div>

      <div className="topbar-group">
        <button className="btn btn-primary btn-import" onClick={onImportClick} disabled={!!busy} data-testid="import-btn">
          <IconFolder size={14} />
          导入
        </button>
        <button className="btn btn-secondary btn-demo-talk" onClick={onDemoTalk} disabled={!!busy} title="新建一份演示草稿" data-testid="top-demo-talk-btn">
          示例素材
        </button>
        <input
          ref={fallbackInputRef}
          type="file"
          multiple
          accept="video/*,audio/*,image/*"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const files = Array.from(e.target.files || []);
            const paths = files.map((f) => (window.lingcutDesktop ? window.lingcutDesktop.getPathForFile(f) : '')).filter(Boolean);
            if (paths.length) {
              setBusy('正在解析…');
              const { assets, errors } = await importPaths(paths);
              addAssetsToPoolAndTimeline(assets, true);
              if (errors.length) showNotice(errors[0]);
              setBusy(null);
            }
            e.target.value = '';
          }}
        />
      </div>

      {busy && <span className="topbar-busy">{busy}</span>}

      <div className="topbar-right">
        <div className="view-menu-wrap" onClick={(e) => e.stopPropagation()}>
          <button className={`btn btn-xs btn-secondary ${viewMenuOpen ? 'active-soft' : ''}`} onClick={() => setViewMenuOpen(!viewMenuOpen)} title="展开或收起面板为窄条、恢复默认布局" data-testid="view-menu-btn">
            <IconLayout size={13} />视图
          </button>
          {viewMenuOpen && (
            <div className="view-dropdown popover-surface" data-testid="view-dropdown">
              <div className="vd-title">收起为窄栏 / 展开面板</div>
              {panelItems.map((item) => {
                const expanded = layout.visible[item.key];
                const icon = expanded
                  ? item.collapseDir === 'left' ? <IconChevronLeft size={12} /> : item.collapseDir === 'up' ? <IconChevronUp size={12} /> : <IconChevronDown size={12} />
                  : item.collapseDir === 'left' || item.key === 'pool' ? <IconChevronRight size={12} /> : item.collapseDir === 'up' ? <IconChevronDown size={12} /> : <IconChevronUp size={12} />;
                return (
                  <button key={item.key} className="vd-item" onClick={() => togglePanel(item.key)} data-testid={`toggle-panel-${item.key}`}>
                    <span className="vd-arrow">{icon}</span>
                    {expanded ? `收起${item.label}为窄条` : `展开${item.label}`}
                  </button>
                );
              })}
              <div className="vd-sep" />
              <button className="vd-item vd-reset" onClick={() => resetLayout()} data-testid="reset-layout">恢复默认布局</button>
            </div>
          )}
        </div>

        <button className="model-pill" onClick={() => setSettingsOpen(true)} title="模型与接口设置">
          <span className={`status-dot ${settings.provider === 'openai' ? 'dot-blue' : 'dot-green'}`} />
          <span className="model-pill-text">{settings.provider === 'demo' ? '本地模式' : (settings.model || '模型')}</span>
        </button>
        <button className="btn btn-primary btn-export" onClick={() => setExportOpen(true)} data-testid="export-btn">
          <IconShare size={13} />导出
        </button>
      </div>
    </header>
  );
}
