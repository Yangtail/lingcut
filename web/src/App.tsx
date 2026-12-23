import { useEffect, useRef } from 'react';
import { useStore } from './store';
import { TopBar } from './components/TopBar';
import { RoughCutPanel } from './components/RoughCutPanel';
import { ChatPanel } from './components/ChatPanel';
import { PreviewPanel } from './components/PreviewPanel';
import { ReviewPlayer } from './components/ReviewPlayer';
import { WorkspacePanel } from './components/WorkspacePanel';
import { Modals } from './components/Modals';
import { HomeView } from './components/HomeView';
import { Splitter } from './components/Splitter';
import { CollapsedHBar, CollapsedSideRail } from './components/PanelRail';
import { IconBook, IconCheck } from './components/Icons';

export function App() {
  const notice = useStore((s) => s.notice);
  const view = useStore((s) => s.view);
  const layout = useStore((s) => s.layout);
  const leftPanelMode = useStore((s) => s.leftPanelMode);
  const previewMode = useStore((s) => s.previewMode);
  const setLayout = useStore((s) => s.setLayout);
  const togglePanel = useStore((s) => s.togglePanel);
  const totalClips = useStore((s) => s.history.present.items.length);

  const centerColRef = useRef<HTMLDivElement>(null);
  const rev = useStore((s) => s.history.present.revision);
  const draftId = useStore((s) => s.draftMeta?.id);

  // 草稿自动保存（防抖 1.2 秒：停下操作后再写磁盘）
  useEffect(() => {
    if (view !== 'editor' || !draftId) return;
    if (rev === useStore.getState().lastSavedRev) return;
    useStore.getState().setSaveState('dirty');
    const timer = setTimeout(() => {
      void useStore.getState().saveDraftNow();
    }, 1200);
    return () => clearTimeout(timer);
  }, [rev, draftId, view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable;
      const s = useStore.getState();

      if (e.key === 'Escape') {
        if (s.settingsOpen) { s.setSettingsOpen(false); return; }
        if (s.exportOpen) { s.setExportOpen(false); return; }
        if (s.view !== 'editor') return;
        if (s.previewCutRanges) { s.stopPreviewCuts(); s.setPlaying(false); return; }
        if (s.auditRange) { s.clearAuditRange(); s.setPlaying(false); return; }
        if (s.draft) { s.discardDraft(); return; }
        s.setSelected([]);
        s.setToolMode('select');
        return;
      }
      if (s.view !== 'editor') return;
      if (typing || e.isComposing || s.settingsOpen || s.exportOpen) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        s.setSelected(s.doc().items.map((it) => it.id));
        return;
      }
      if (e.ctrlKey || e.metaKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        s.setPlaying(!s.playing);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (s.selectedIds.length) {
          e.preventDefault();
          s.commit(s.selectedIds.map((id) => ({ type: 'clip.remove' as const, id, ripple: s.magnetic })));
        }
      } else if (e.key.toLowerCase() === 's') {
        s.setSnapEnabled(!s.snapEnabled);
        s.showNotice(`对齐吸附已${!s.snapEnabled ? '开启' : '关闭'}`);
      } else if (e.key.toLowerCase() === 'v') {
        s.setToolMode('select');
      } else if (e.key.toLowerCase() === 'c') {
        if (e.shiftKey) window.dispatchEvent(new Event('lingcut:toggle-autocut'));
        else s.setToolMode('manual-cut');
      } else if (e.key.toLowerCase() === 'm') {
        const count = s.doc().markers?.length ?? 0;
        const mColor = ['#bf5af2', '#0a84ff', '#30d158', '#ff9f0a'][count % 4];
        s.commit([{ type: 'marker.add', marker: { time: s.playhead, label: `标记 ${count + 1}`, color: mColor } }]);
        s.showNotice(`已在 ${s.playhead.toFixed(2)}s 处打标记`);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const step = e.shiftKey ? 1 : 1 / s.doc().fps;
        s.setPlaying(false);
        s.setPlayhead(s.playhead + (e.key === 'ArrowLeft' ? -step : step));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app-shell">
      {view === 'home' ? (
        <HomeView />
      ) : (
        <div className="editor-shell">
          <TopBar />
          <div className="editor-body-flex">
            {layout.visible.chat ? (
              <>
                <div className="chat-slot" style={{ width: layout.chatWidth }}>
                  {leftPanelMode === 'chat' ? <ChatPanel /> : <RoughCutPanel />}
                </div>
                <Splitter
                  orientation="vertical"
                  onResize={(dx) => setLayout({ chatWidth: Math.max(300, Math.min(620, useStore.getState().layout.chatWidth + dx)) })}
                />
              </>
            ) : (
              <CollapsedSideRail
                label={leftPanelMode === 'chat' ? '对话' : '文稿粗剪'}
                hint="点击展开左侧面板"
                onExpand={() => togglePanel('chat')}
                testId="chat-rail-expand"
                icon={<IconBook size={15} />}
              />
            )}

            <div className="center-flex" ref={centerColRef}>
              {layout.visible.preview ? (
                <div className="preview-slot" style={{ flex: layout.visible.timeline ? `0 0 ${layout.previewRatio * 100}%` : '1 1 auto' }}>
                  {previewMode === 'canvas' ? <PreviewPanel /> : <ReviewPlayer />}
                </div>
              ) : (
                <CollapsedHBar
                  label="预览区"
                  detail="预览画面已收起为窄条"
                  direction="down"
                  onExpand={() => togglePanel('preview')}
                  testId="preview-rail-expand"
                />
              )}

              {layout.visible.preview && layout.visible.timeline && (
                <Splitter
                  orientation="horizontal"
                  onResize={(dy) => {
                    const h = centerColRef.current?.clientHeight || 600;
                    const nextRatio = Math.max(0.18, Math.min(0.75, useStore.getState().layout.previewRatio + dy / h));
                    setLayout({ previewRatio: nextRatio });
                  }}
                />
              )}

              {!layout.visible.preview && !layout.visible.timeline && (
                <div className="both-collapsed-hint">
                  <p>预览与时间轴都已收拢为窄条</p>
                  <span>点击上方「↓ 预览区」或下方「↑ 时间轴」窄条即可重新展开</span>
                </div>
              )}

              {layout.visible.timeline ? (
                <div className="workspace-slot">
                  <WorkspacePanel />
                </div>
              ) : (
                <CollapsedHBar
                  label="时间轴"
                  detail={`已收起 · 当前 ${totalClips} 个片段`}
                  direction="up"
                  onExpand={() => togglePanel('timeline')}
                  testId="timeline-rail-expand"
                />
              )}
            </div>
          </div>
        </div>
      )}
      <Modals />
      {notice && (
        <div className="toast" role="status" title="点击关闭提示" onClick={() => useStore.setState({ notice: null })}>
          <span className="toast-badge"><IconCheck size={11} /></span>
          <span>{notice}</span>
        </div>
      )}
    </div>
  );
}
