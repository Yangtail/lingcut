import { useState } from 'react';
import { useStore } from '../store';
import { collectToLibrary, importPaths, streamUrlForPath } from '../api';
import { Timeline } from './Timeline';
import { LibraryBrowser } from './LibraryBrowser';
import { Splitter } from './Splitter';
import { libraryItemToActions } from '../../../shared/libraryActions';
import type { LibraryItem, MediaAsset, TrackKind } from '../../../shared/types';
import { endOf, getMainTrackId, itemsOnTrack, roundTime, uid } from '../../../shared/types';
import type { Action } from '../../../shared/actions';
import { setAssetDragData } from '../utils/dnd';
import { IconChevronDown, IconChevronLeft, IconClose, IconPlus, IconStar } from './Icons';

export function WorkspacePanel() {
  const doc = useStore((s) => s.history.present);
  const commit = useStore((s) => s.commit);
  const showNotice = useStore((s) => s.showNotice);
  const setPreviewOverride = useStore((s) => s.setPreviewOverride);
  const layout = useStore((s) => s.layout);
  const togglePanel = useStore((s) => s.togglePanel);
  const setLayout = useStore((s) => s.setLayout);
  const [pxPerSec, setPxPerSec] = useState(64);
  const [poolTab, setPoolTab] = useState<'draft' | 'library'>('draft');
  const [importing, setImporting] = useState(false);

  const addTrack = (kind: TrackKind) => {
    const id = uid('track');
    const label = kind === 'video' ? '新视频轨' : kind === 'audio' ? '新音频轨' : '新字幕轨';
    commit([{ type: 'track.create', id, kind, name: label }]);
  };

  const appendAsset = (asset: MediaAsset) => {
    if (asset.kind === 'audio') {
      let aTrack = doc.trackOrder.find((tid) => doc.tracks[tid]?.kind === 'audio');
      const actions: Action[] = [];
      if (!aTrack) {
        aTrack = uid('track');
        actions.push({ type: 'track.create', id: aTrack, kind: 'audio', name: '音频轨' });
      }
      const end = doc.items.filter((it) => it.track === aTrack).reduce((m, it) => Math.max(m, endOf(it)), 0);
      actions.push({
        type: 'clip.add',
        item: { track: aTrack, kind: 'audio', assetId: asset.id, name: asset.name, start: roundTime(end), duration: asset.duration, srcIn: 0, speed: 1 },
        ripple: false,
      });
      commit(actions);
      showNotice('音频已追加到音频轨');
      return;
    }
    const mainId = getMainTrackId(doc);
    if (!mainId) {
      const id = uid('track');
      commit([
        { type: 'track.create', id, kind: 'video', name: '主视频轨' },
        { type: 'clip.add', item: { track: id, kind: 'video', assetId: asset.id, name: asset.name, start: 0, duration: asset.duration, srcIn: 0, speed: 1 }, ripple: false },
      ]);
      return;
    }
    const items = itemsOnTrack(doc, mainId);
    const end = items.reduce((m, it) => Math.max(m, endOf(it)), 0);
    commit([{ type: 'clip.add', item: { track: mainId, kind: 'video', assetId: asset.id, name: asset.name, start: roundTime(end), duration: asset.duration, srcIn: 0, speed: 1 }, ripple: false }]);
  };

  const onUseLibraryItem = (item: LibraryItem) => {
    const s = useStore.getState();
    const actions = libraryItemToActions(item, s.doc(), {
      target: item.kind === 'preset' ? 'selection' : 'timeline',
      selectedIds: s.selectedIds,
      playhead: s.playhead,
    });
    if (!actions.length) {
      showNotice(item.kind === 'preset' && item.category !== 'text' ? '没有找到可应用的目标片段（请先在时间轴选中片段）' : '未找到可用轨道');
      return;
    }
    commit(actions);
    showNotice(item.kind === 'file' ? `已把「${item.name}」加入时间轴` : `已应用素材预设「${item.name}」`);
  };

  const fitWindow = () => {
    const maxEnd = doc.items.reduce((m, it) => Math.max(m, endOf(it)), 0) || 16;
    const area = document.querySelector('.timeline-scroll');
    const avail = area ? Math.max(300, area.clientWidth - 180) : 900;
    setPxPerSec(Math.max(15, Math.min(300, avail / (maxEnd + 3))));
  };

  const onDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files || []);
    if (!files.length) return;
    if (!window.lingcutDesktop) {
      showNotice('请通过独立桌面窗口拖入本地文件');
      return;
    }
    const paths = files.map((f) => window.lingcutDesktop!.getPathForFile(f)).filter(Boolean);
    setImporting(true);
    try {
      const { assets, errors } = await importPaths(paths);
      if (assets.length) {
        commit([{ type: 'assets.add', assets }]);
        setPoolTab('draft');
        showNotice(`已导入 ${assets.length} 个文件到当前草稿素材库`);
      }
      if (errors.length) showNotice(errors[0]);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '拖入导入失败');
    } finally {
      setImporting(false);
    }
  };

  const poolVisible = layout.visible.pool;

  return (
    <section className="workspace-panel" data-area="工作区">
      <div className="panel-header ws-header">
        <div className="panel-title">
          <span>时间轴</span>
          <span className="title-sub">滚轮横移 · 边缘修剪 · Ctrl+Z 撤销</span>
        </div>
        <div className="ws-toolbar">
          <button className={`glass-pill ${poolVisible ? 'glass-pill-active' : ''}`} onClick={() => togglePanel('pool')} title={poolVisible ? '收起素材库侧边栏' : '展开素材库侧边栏'}>
            {poolVisible ? '收起素材栏' : '展开素材栏'} · {doc.assets.length}
          </button>
          <div className="segment-group track-add-group">
            <button className="seg-btn seg-sm" onClick={() => addTrack('video')} data-testid="add-video-track"><IconPlus size={11} />视频轨</button>
            <button className="seg-btn seg-sm" onClick={() => addTrack('audio')}><IconPlus size={11} />音频轨</button>
            <button className="seg-btn seg-sm" onClick={() => addTrack('caption')}><IconPlus size={11} />字幕轨</button>
          </div>
          <div className="zoom-control">
            <input type="range" min={15} max={240} value={pxPerSec} onChange={(e) => setPxPerSec(Number(e.target.value))} className="zoom-slider" aria-label="时间轴缩放" />
            <button className="glass-pill" onClick={fitWindow}>适应</button>
          </div>
          <button
            className="collapse-arrow-btn"
            onClick={() => togglePanel('timeline')}
            title="收起时间轴为底部窄横条（点击底部箭头可再次呼出）"
            aria-label="收起时间轴"
            data-testid="collapse-timeline-btn"
          >
            <IconChevronDown size={15} />
          </button>
        </div>
      </div>

      <div className="ws-body" onDragOver={(e) => e.preventDefault()} onDrop={onDropFiles}>
        {poolVisible && (
          <aside className="media-pool v2-pool" style={{ width: layout.poolWidth }} data-testid="media-pool">
            <div className="pool-tabs-row">
              <div className="pool-tabs">
                <button className={`pool-tab ${poolTab === 'draft' ? 'active' : ''}`} onClick={() => setPoolTab('draft')}>本草稿素材</button>
                <button className={`pool-tab ${poolTab === 'library' ? 'active' : ''}`} onClick={() => setPoolTab('library')} data-testid="pool-tab-library">素材中心</button>
              </div>
              <button
                className="collapse-arrow-btn pool-collapse-btn"
                onClick={() => togglePanel('pool')}
                title="收起素材库为侧边窄栏（点窄条箭头可再次呼出）"
                aria-label="收起素材库侧边栏"
                data-testid="collapse-pool-btn"
              >
                <IconChevronLeft size={14} />
              </button>
            </div>

            {poolTab === 'draft' ? (
              <div className="pool-list">
                {doc.assets.length === 0 && (
                  <div className="pool-empty">
                    本草稿还没有素材
                    <p>点击顶部「导入」添加素材文件</p>
                  </div>
                )}
                {doc.assets.map((a) => (
                  <div
                    key={a.id}
                    className="asset-card draggable-card"
                    draggable
                    onDragStart={(e) => setAssetDragData(e, { source: 'draft', id: a.id })}
                    title="可拖拽到下方轨道（精确落点）或右侧预览画面（放到鼠标位置）"
                  >
                    <div className="asset-thumb" onClick={() => { setPreviewOverride({ url: streamUrlForPath(a.path), label: a.name }); useStore.getState().setPlaying(false); }} title="在预览区播放原始素材">
                      {a.thumbUrl ? <img src={a.thumbUrl} alt="" /> : <span className="asset-kind-icon">{a.kind === 'audio' ? '音频' : a.kind === 'image' ? '贴纸/图片' : '视频'}</span>}
                      <span className="asset-dur">{a.duration.toFixed(1)}s</span>
                    </div>
                    <div className="asset-name" title={a.name}>{a.name}</div>
                    <div className="asset-meta">{a.width ? `${a.width}×${a.height} · ` : ''}{a.hasAudio ? '带声音' : '无音轨'}</div>
                    <div className="asset-btns">
                      <button className="btn btn-xs btn-append" onClick={() => appendAsset(a)} data-testid={`append-${a.id}`}>追加到轨道</button>
                      <button
                        className="icon-btn icon-btn-sm"
                        title="收藏到「我的素材中心」（跨草稿永久保存）"
                        onClick={async () => {
                          try {
                            await collectToLibrary(a);
                            window.dispatchEvent(new Event('lingcut:refresh-library'));
                            showNotice(`已把「${a.name}」保存到个人素材中心`);
                          } catch (err) {
                            showNotice(err instanceof Error ? err.message : '收藏失败');
                          }
                        }}
                        data-testid={`collect-${a.id}`}
                      >
                        <IconStar size={13} />
                      </button>
                      <button
                        className="icon-btn icon-btn-sm"
                        title="从本草稿素材库移除（时间轴未引用时）"
                        onClick={() => {
                          if (doc.items.some((it) => it.assetId === a.id)) {
                            showNotice('该素材已放在时间轴上，请先删除对应片段');
                            return;
                          }
                          commit([{ type: 'assets.remove', assetId: a.id }]);
                        }}
                      >
                        <IconClose size={12} />
                      </button>
                    </div>
                  </div>
                ))}
                {importing && <div className="pool-loading">正在解析文件…</div>}
              </div>
            ) : (
              <div className="pool-library-wrap">
                <LibraryBrowser compact hasSelection={useStore.getState().selectedIds.length > 0} onUseItem={onUseLibraryItem} />
              </div>
            )}
          </aside>
        )}

        {poolVisible && (
          <Splitter
            orientation="vertical"
            onResize={(dx) => setLayout({ poolWidth: Math.max(200, Math.min(400, useStore.getState().layout.poolWidth + dx)) })}
          />
        )}

        <Timeline pxPerSec={pxPerSec} setPxPerSec={setPxPerSec} />
      </div>
    </section>
  );
}
