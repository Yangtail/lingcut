import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { itemsOnTrack } from '../../../shared/types';
import { collectSnapPoints, resolveSnap, type SnapHold } from '../../../shared/snap';
import { endOf, roundTime, trackDisplayName } from '../../../shared/types';
import type { ClipItem, ProjectDoc, TrackId } from '../../../shared/types';
import type { Action } from '../../../shared/actions';
import { Waveform } from './Waveform';
import { EditToolbar } from './EditToolbar';
import { hasAssetDragData, readAssetDragData } from '../utils/dnd';
import { applyAssetDrop } from '../utils/dropHelper';
import { IconChevronDown, IconChevronRight, IconChevronUp, IconClose, IconEye, IconEyeOff, IconLock, IconUnlock, IconMute, IconVolume } from './Icons';

const HEADER_W = 178;

type DragState =
  | { mode: 'scrub'; rulerLeft: number }
  | { mode: 'marquee'; x0: number; y0: number }
  | {
      mode: 'move' | 'trim-left' | 'trim-right' | 'retime-left' | 'retime-right';
      startX: number;
      baseDoc: ProjectDoc;
      primaryId: string;
      ids: string[];
      init: Map<string, ClipItem>;
      hold: SnapHold | null;
    };

const fmtTick = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return s % 1 !== 0 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export function Timeline({ pxPerSec, setPxPerSec }: { pxPerSec: number; setPxPerSec: (v: React.SetStateAction<number>) => void }) {
  const doc = useStore((s) => s.history.present);
  const draft = useStore((s) => s.draft);
  const selectedIds = useStore((s) => s.selectedIds);
  const playhead = useStore((s) => s.playhead);
  const toolMode = useStore((s) => s.toolMode);
  const stretchRetime = useStore((s) => s.stretchRetime);
  const [editMarker, setEditMarker] = useState<{ id: string; label: string; color: string; time: number } | null>(null);
  const [dropLine, setDropLine] = useState<{ time: number; trackId: string } | null>(null);

  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; clipId?: string; markerId?: string } | null>(null);
  const [editCap, setEditCap] = useState<{ id: string; text: string } | null>(null);
  const [renaming, setRenaming] = useState<{ trackId: string; value: string } | null>(null);

  const dragRef = useRef<DragState | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pxPerSecRef = useRef(pxPerSec);
  pxPerSecRef.current = pxPerSec;

  // 非被动滚轮监听：滚轮横向滑动时间轴；Shift+滚轮上下滚轨道；Ctrl+滚轮以鼠标位置为中心缩放
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const cur = pxPerSecRef.current;
        const next = Math.max(15, Math.min(300, cur * Math.exp(-e.deltaY * 0.0018)));
        const rect = el.getBoundingClientRect();
        const offsetFromHeaderLeft = e.clientX - rect.left - 178;
        const anchorTime = (el.scrollLeft + offsetFromHeaderLeft) / cur;
        pxPerSecRef.current = next;
        setPxPerSec(next);
        requestAnimationFrame(() => {
          el.scrollLeft = Math.max(0, anchorTime * next - offsetFromHeaderLeft);
        });
        return;
      }
      if (e.shiftKey) {
        e.preventDefault();
        el.scrollTop += e.deltaY;
        return;
      }
      const horizontalDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (horizontalDelta !== 0) {
        e.preventDefault();
        el.scrollLeft += horizontalDelta;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setPxPerSec]);

  const totalDur = useMemo(() => {
    const maxEnd = doc.items.reduce((m, it) => Math.max(m, endOf(it)), 0);
    return Math.max(20, maxEnd + 6);
  }, [doc.items]);
  const totalWidth = Math.ceil(totalDur * pxPerSec);
  const activeDocForItems = draft ? draft.after : doc;

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const s = useStore.getState();
      if (d.mode === 'scrub') {
        s.setPlayhead((e.clientX - d.rulerLeft) / pxPerSec);
        return;
      }
      if (d.mode === 'marquee') {
        setMarqueeRect({
          x0: Math.min(d.x0, e.clientX), y0: Math.min(d.y0, e.clientY),
          x1: Math.max(d.x0, e.clientX), y1: Math.max(d.y0, e.clientY),
        });
        return;
      }
      const dxSec = (e.clientX - d.startX) / pxPerSec;
      const base = d.baseDoc;
      const thresholdSec = 8 / pxPerSec;
      const pts = collectSnapPoints(base, s.playhead, d.ids);
      const primaryInit = d.init.get(d.primaryId)!;

      if (d.mode === 'move') {
        let rawStart = primaryInit.start + dxSec;
        if (s.snapEnabled && !e.altKey) {
          const res = resolveSnap(pts, [rawStart, rawStart + primaryInit.duration], thresholdSec, d.hold);
          rawStart += res.delta;
          d.hold = res.hold;
          setSnapGuide(res.snapAt);
        } else {
          d.hold = null;
          setSnapGuide(null);
        }
        let delta = rawStart - primaryInit.start;
        const minStart = Math.min(...Array.from(d.init.values()).map((it) => it.start));
        delta = Math.max(delta, -minStart);
        if (d.ids.length === 1) {
          const others = base.items.filter((o) => o.track === primaryInit.track && o.id !== d.primaryId);
          const leftBound = others.filter((o) => endOf(o) <= primaryInit.start + 1e-6).reduce((m, o) => Math.max(m, endOf(o)), 0);
          const rightBound = others.filter((o) => o.start >= primaryInit.start + primaryInit.duration - 1e-6).reduce((m, o) => Math.min(m, o.start), Infinity);
          const gapMin = leftBound;
          const gapMax = Math.max(leftBound, rightBound - primaryInit.duration);
          const clampedStart = Math.max(gapMin, Math.min(gapMax, primaryInit.start + delta));
          delta = clampedStart - primaryInit.start;
        }

        let targetTrack: TrackId | undefined;
        const hoveredRow = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('[data-track-id]') as HTMLElement | null;
        if (d.ids.length === 1 && hoveredRow) {
          const tid = hoveredRow.getAttribute('data-track-id')!;
          const tr = s.history.present.tracks[tid];
          if (tr && tr.kind === primaryInit.kind) targetTrack = tid;
        }

        const actions: Action[] = [];
        for (const id of d.ids) {
          const init = d.init.get(id)!;
          actions.push({
            type: 'clip.move',
            id,
            trackId: id === d.primaryId ? targetTrack : undefined,
            start: roundTime(Math.max(0, init.start + delta)),
            ripple: false,
          });
        }
        s.commit(actions);
      } else if (d.mode === 'retime-left' || d.mode === 'retime-right') {
        const init = d.init.get(d.primaryId)!;
        const srcTotal = init.duration * init.speed;
        const endInit = init.start + init.duration;
        const rawDur = d.mode === 'retime-right' ? init.duration + dxSec : endInit - (init.start + dxSec);
        const durMin = Math.max(0.12, srcTotal / 4);
        const durMax = srcTotal / 0.25;
        const clampedDur = Math.max(durMin, Math.min(durMax, rawDur));
        const newSpeed = Math.max(0.25, Math.min(4, Math.round((srcTotal / clampedDur) * 100) / 100));
        const finalDur = roundTime(srcTotal / newSpeed);
        const start = d.mode === 'retime-left' ? Math.max(0, roundTime(endInit - finalDur)) : init.start;
        s.commit([{ type: 'clip.stretch', id: d.primaryId, start, duration: finalDur, speed: newSpeed }]);
      } else if (d.mode === 'trim-left') {
        const init = d.init.get(d.primaryId)!;
        let rawStart = Math.max(0, init.start + dxSec);
        if (s.snapEnabled && !e.altKey) {
          const res = resolveSnap(pts, [rawStart], thresholdSec, d.hold);
          rawStart = Math.max(0, rawStart + res.delta);
          d.hold = res.hold;
          setSnapGuide(res.snapAt);
        } else {
          setSnapGuide(null);
        }
        const shift = rawStart - init.start;
        const duration = init.duration - shift;
        if (duration >= 0.1) {
          s.commit([{ type: 'clip.trim', id: d.primaryId, start: roundTime(rawStart), duration: roundTime(duration), srcIn: roundTime(init.srcIn + shift * init.speed) }]);
        }
      } else if (d.mode === 'trim-right') {
        const init = d.init.get(d.primaryId)!;
        let rawEnd = init.start + init.duration + dxSec;
        if (s.snapEnabled && !e.altKey) {
          const res = resolveSnap(pts, [rawEnd], thresholdSec, d.hold);
          rawEnd += res.delta;
          d.hold = res.hold;
          setSnapGuide(res.snapAt);
        } else {
          setSnapGuide(null);
        }
        const duration = Math.max(0.1, rawEnd - init.start);
        s.commit([{ type: 'clip.trim', id: d.primaryId, start: init.start, duration: roundTime(duration), srcIn: init.srcIn }]);
      }
    };

    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const s = useStore.getState();
      if (d.mode === 'marquee') {
        const box = {
          left: Math.min(d.x0, e.clientX), right: Math.max(d.x0, e.clientX),
          top: Math.min(d.y0, e.clientY), bottom: Math.max(d.y0, e.clientY),
        };
        const hitIds: string[] = [];
        document.querySelectorAll('[data-clip-id]').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top) {
            const id = el.getAttribute('data-clip-id');
            if (id) hitIds.push(id);
          }
        });
        s.setSelected(hitIds);
        setMarqueeRect(null);
      } else if (d.mode !== 'scrub') {
        s.endGesture();
      }
      dragRef.current = null;
      setSnapGuide(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [pxPerSec]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const onRulerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    useStore.getState().setPlaying(false);
    useStore.getState().setPlayhead(Math.max(0, (e.clientX - rect.left) / pxPerSec));
    dragRef.current = { mode: 'scrub', rulerLeft: rect.left };
  };

  const onLaneDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || toolMode === 'manual-cut' || e.shiftKey) return;
    setMenu(null);
    useStore.getState().setSelected([]);
    dragRef.current = { mode: 'marquee', x0: e.clientX, y0: e.clientY };
  };

  const onClipDown = (e: React.PointerEvent<HTMLDivElement>, it: ClipItem) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setMenu(null);
    const s = useStore.getState();
    const tr = s.history.present.tracks[it.track];

    if (s.toolMode === 'manual-cut') {
      s.setSelected([it.id]);
      if (!tr?.locked && !draft) {
        const laneRect = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
        const at = roundTime((e.clientX - laneRect.left) / pxPerSec);
        s.commit([{ type: 'clip.split', id: it.id, at }]);
      }
      return;
    }

    let nextSel: string[];
    if (e.shiftKey) {
      nextSel = selectedIds.includes(it.id) ? selectedIds.filter((x) => x !== it.id) : [...selectedIds, it.id];
    } else if (selectedIds.includes(it.id)) {
      nextSel = selectedIds;
    } else {
      nextSel = [it.id];
    }
    s.setSelected(nextSel);
    if (draft || tr?.locked) return;

    s.beginGesture();
    s.setPlaying(false);
    const ids = nextSel.length ? nextSel : [it.id];
    const init = new Map<string, ClipItem>();
    for (const id of ids) {
      const found = s.history.present.items.find((x) => x.id === id);
      if (found && !s.history.present.tracks[found.track]?.locked) init.set(id, { ...found });
    }
    if (!init.size) {
      s.endGesture();
      return;
    }
    dragRef.current = {
      mode: 'move', startX: e.clientX, baseDoc: s.history.present,
      primaryId: it.id, ids: Array.from(init.keys()), init, hold: null,
    };
  };

  const onHandleDown = (e: React.PointerEvent<HTMLDivElement>, it: ClipItem, side: 'left' | 'right') => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;
    const s = useStore.getState();
    if (draft || s.history.present.tracks[it.track]?.locked) return;
    s.setSelected([it.id]);
    s.beginGesture();
    s.setPlaying(false);
    const asset = it.assetId ? s.history.present.assets.find((a) => a.id === it.assetId) : undefined;
    const canStretchRetime = s.stretchRetime && it.speed > 0 && asset?.kind !== 'image' && it.kind !== 'caption';
    dragRef.current = {
      mode: canStretchRetime ? (side === 'left' ? 'retime-left' : 'retime-right') : (side === 'left' ? 'trim-left' : 'trim-right'),
      startX: e.clientX, baseDoc: s.history.present,
      primaryId: it.id, ids: [it.id], init: new Map([[it.id, { ...it }]]), hold: null,
    };
  };

  const trackIds = doc.trackOrder;
  const removedGhosts = draft ? doc.items.filter((it) => draft.summary.removedIds.includes(it.id)) : [];
  const stepSec = pxPerSec >= 160 ? 1 : pxPerSec >= 90 ? 2 : pxPerSec >= 55 ? 5 : pxPerSec >= 30 ? 10 : 30;
  const ticks: number[] = [];
  for (let t = 0; t <= totalDur; t += stepSec) ticks.push(roundTime(t));

  const moveTrackOrder = (tid: TrackId, delta: number) => {
    const idx = trackIds.indexOf(tid);
    const nextOrder = idx + delta;
    if (nextOrder < 0 || nextOrder >= trackIds.length) return;
    useStore.getState().commit([{ type: 'track.move', trackId: tid, order: nextOrder }]);
  };

  return (
    <div className={`timeline-wrap tool-${toolMode} ${stretchRetime ? 'stretch-mode' : ''}`} data-testid="timeline">
      <EditToolbar />
      {draft && (
        <div className="draft-banner">
          <span className="draft-banner-text">AI 方案预演 · 虚线框为变更片段，红纹为待删片段</span>
          <button className="btn btn-primary btn-xs" onClick={() => useStore.getState().applyDraft()} data-testid="draft-apply-top">应用</button>
          <button className="btn btn-xs btn-secondary" onClick={() => useStore.getState().discardDraft()}>放弃</button>
        </div>
      )}
      <div className="timeline-scroll" ref={scrollRef}>
        <div className="timeline-canvas" style={{ width: HEADER_W + totalWidth }}>
          <div className="tl-ruler-row">
            <div className="tl-corner" style={{ width: HEADER_W }}>
              <span>轨道 / 时间</span>
              <span className="corner-hint">{pxPerSec.toFixed(0)} px/s</span>
            </div>
            <div className="tl-ruler" style={{ width: totalWidth }} onPointerDown={onRulerDown} data-testid="ruler">
              {ticks.map((t) => (
                <div key={t} className="tl-tick" style={{ left: t * pxPerSec }}>
                  <span>{fmtTick(t)}</span>
                </div>
              ))}
              {(doc.markers ?? []).map((m) => (
                <div
                  key={m.id}
                  data-marker-id={m.id}
                  className="tl-marker-pin"
                  style={{ left: m.time * pxPerSec, backgroundColor: m.color || '#bf5af2' }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (e.button !== 0) return;
                    useStore.getState().setPlaying(false);
                    useStore.getState().setPlayhead(m.time);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setMenu(null);
                    setEditMarker({ id: m.id, label: m.label, color: m.color || '#bf5af2', time: m.time });
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setMenu({ x: e.clientX, y: e.clientY, markerId: m.id });
                  }}
                  title={`标记：${m.label}（${m.time.toFixed(2)}s）\n单击跳转，双击编辑，右键菜单删除`}
                >
                  <span>{m.label.slice(0, 6)}</span>
                </div>
              ))}
            </div>
          </div>

          {trackIds.map((tid, trackIndex) => {
            const tr = doc.tracks[tid];
            if (!tr) return null;
            const collapsed = Boolean(tr.collapsed);
            const rowH = collapsed ? 28 : 64;
            const list = itemsOnTrack(activeDocForItems, tid);
            return (
              <div key={tid} className="tl-track-row" data-track-id={tid} style={{ height: rowH }}>
                <div className="tl-track-header" style={{ width: HEADER_W, height: rowH }}>
                  <div className="th-top">
                    <span className={`th-kind kind-${tr.kind}`} />
                    {renaming?.trackId === tid ? (
                      <input
                        className="th-rename-input"
                        autoFocus
                        value={renaming.value}
                        onChange={(e) => setRenaming({ trackId: tid, value: e.target.value })}
                        onBlur={() => {
                          useStore.getState().commit([{ type: 'track.update', trackId: tid, patch: { name: renaming.value.trim() || undefined } }]);
                          setRenaming(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          if (e.key === 'Escape') setRenaming(null);
                        }}
                      />
                    ) : (
                      <span className="th-name" title={`双击重命名：${trackDisplayName(doc, tid)}`} onDoubleClick={() => setRenaming({ trackId: tid, value: tr.name || trackDisplayName(doc, tid) })}>
                        {trackDisplayName(doc, tid)}
                      </span>
                    )}
                  </div>
                  {!collapsed && (
                    <div className="th-controls">
                      <div className="th-icon-group">
                        <button className={`th-icon-btn ${tr.hidden ? 'flag-on' : ''}`} title={tr.hidden ? '已隐藏（点击恢复显示）' : '隐藏此轨'} onClick={() => useStore.getState().commit([{ type: 'track.update', trackId: tid, patch: { hidden: !tr.hidden } }])}>
                          {tr.hidden ? <IconEyeOff size={13} /> : <IconEye size={13} />}
                        </button>
                        {tr.kind !== 'caption' && (
                          <button className={`th-icon-btn ${tr.muted ? 'flag-on' : ''}`} title={tr.muted ? '已静音（点击取消静音）' : '静音此轨'} onClick={() => useStore.getState().commit([{ type: 'track.update', trackId: tid, patch: { muted: !tr.muted } }])}>
                            {tr.muted ? <IconMute size={13} /> : <IconVolume size={13} />}
                          </button>
                        )}
                        <button className={`th-icon-btn ${tr.locked ? 'flag-on' : ''}`} title={tr.locked ? '已锁定（点击解锁）' : '锁定此轨防止误改'} onClick={() => useStore.getState().commit([{ type: 'track.update', trackId: tid, patch: { locked: !tr.locked } }])}>
                          {tr.locked ? <IconLock size={13} /> : <IconUnlock size={13} />}
                        </button>
                      </div>
                      <div className="th-hover-group">
                        <button className="th-icon-btn" title="上移轨道" onClick={() => moveTrackOrder(tid, -1)} disabled={trackIndex === 0}>
                          <IconChevronUp size={13} />
                        </button>
                        <button className="th-icon-btn" title="下移轨道" onClick={() => moveTrackOrder(tid, 1)} disabled={trackIndex === trackIds.length - 1}>
                          <IconChevronDown size={13} />
                        </button>
                        <button className="th-icon-btn th-del" title="删除轨道（Ctrl+Z 可撤销）" onClick={() => { useStore.getState().commit([{ type: 'track.delete', trackId: tid }]); useStore.getState().showNotice('已删除轨道，可按 Ctrl+Z 撤销'); }}>
                          <IconClose size={13} />
                        </button>
                      </div>
                    </div>
                  )}
                  <button className="th-collapse" title={collapsed ? '展开轨道' : '折叠成窄条'} onClick={() => useStore.getState().commit([{ type: 'track.update', trackId: tid, patch: { collapsed: !collapsed } }])}>
                    {collapsed ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}
                  </button>
                </div>

                <div
                  className={`tl-lane ${tr.locked ? 'lane-locked' : ''} ${tr.hidden ? 'lane-hidden' : ''}`}
                  style={{ width: totalWidth }}
                  onPointerDown={onLaneDown}
                  onDragOver={(e) => {
                    if (!hasAssetDragData(e)) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                    const rect = e.currentTarget.getBoundingClientRect();
                    const raw = Math.max(0, (e.clientX - rect.left) / pxPerSec);
                    const res = resolveSnap(collectSnapPoints(doc, playhead, []), [raw], 8 / pxPerSec, null);
                    setDropLine({ time: roundTime(Math.max(0, raw + res.delta)), trackId: tid });
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropLine(null);
                  }}
                  onDrop={(e) => {
                    if (!hasAssetDragData(e)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDropLine(null);
                    const payload = readAssetDragData(e);
                    if (!payload) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const raw = Math.max(0, (e.clientX - rect.left) / pxPerSec);
                    const res = resolveSnap(collectSnapPoints(doc, playhead, []), [raw], 8 / pxPerSec, null);
                    void applyAssetDrop(payload, { trackId: tid, time: roundTime(Math.max(0, raw + res.delta)) });
                  }}
                >
                  {dropLine && dropLine.trackId === tid && (
                    <div className="drop-insert-line" style={{ left: dropLine.time * pxPerSec }} title="松开在此位置放置素材" />
                  )}
                  {list.map((it) => {
                    const isSel = !draft && selectedIds.includes(it.id);
                    const isAdd = draft?.summary.addedIds.includes(it.id);
                    const isChg = draft?.summary.changedIds.includes(it.id);
                    return (
                      <div
                        key={it.id}
                        data-clip-id={it.id}
                        className={`clip clip-${it.kind} ${isSel ? 'selected' : ''} ${isAdd ? 'ghost-add' : ''} ${isChg ? 'ghost-changed' : ''}`}
                        style={{ left: it.start * pxPerSec, width: Math.max(6, it.duration * pxPerSec) }}
                        onPointerDown={(e) => onClipDown(e, it)}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (it.kind === 'caption') setEditCap({ id: it.id, text: it.text || it.name });
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!selectedIds.includes(it.id)) useStore.getState().setSelected([it.id]);
                          setMenu({ x: e.clientX, y: e.clientY, clipId: it.id });
                        }}
                        title={`${it.name}\n位置 ${it.start.toFixed(2)}s · 时长 ${it.duration.toFixed(2)}s · 源入点 ${it.srcIn.toFixed(2)}s · ${it.speed}x`}
                      >
                        {it.kind !== 'caption' && it.assetId && (() => {
                          const asset = activeDocForItems.assets.find((a) => a.id === it.assetId);
                          if (!asset || (it.kind !== 'audio' && !asset.hasAudio)) return null;
                          return <Waveform asset={asset} srcIn={it.srcIn} duration={it.duration} speed={it.speed} isAudio={it.kind === 'audio'} />;
                        })()}
                        <div className="clip-inner">
                          <span className="clip-label">{it.kind === 'caption' ? `T: ${it.text || it.name}` : it.name}</span>
                          <span className="clip-meta">
                            {it.speed === 0 || it.freeze ? `定格画面 · ${it.duration.toFixed(1)}s` : `${it.duration.toFixed(1)}s${it.speed !== 1 ? ` · ${it.speed}x` : ''}`}
                          </span>
                        </div>
                        <div className="clip-tags">
                          {(it.speed === 0 || it.freeze) && <span className="tag-pill tag-freeze">定格</span>}
                          {it.reversed && <span className="tag-pill tag-rev">倒放</span>}
                          {it.transitionIn && <span className="tag-pill tag-tr">{it.transitionIn.type === 'dissolve' ? '叠化' : it.transitionIn.type === 'fadeblack' ? '黑场' : '淡入'}</span>}
                        </div>
                        {!draft && !tr.locked && (
                          <>
                            <div className="clip-handle left" onPointerDown={(e) => onHandleDown(e, it, 'left')} />
                            <div className="clip-handle right" onPointerDown={(e) => onHandleDown(e, it, 'right')} />
                          </>
                        )}
                      </div>
                    );
                  })}

                  {removedGhosts.filter((g) => g.track === tid).map((g) => (
                    <div
                      key={`ghost_${g.id}`}
                      className="clip clip-ghost-removed"
                      style={{ left: g.start * pxPerSec, width: Math.max(6, g.duration * pxPerSec) }}
                    >
                      <div className="clip-inner"><span className="clip-label">删除：{g.text || g.name}</span></div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          <div className="playhead-line" style={{ left: HEADER_W + playhead * pxPerSec }} data-testid="playhead-line">
            <div className="playhead-cap" />
          </div>
          {snapGuide !== null && (
            <div className="snap-guide-line" style={{ left: HEADER_W + snapGuide * pxPerSec }} />
          )}
        </div>
      </div>

      {marqueeRect && (
        <div
          className="marquee-box"
          style={{
            left: marqueeRect.x0, top: marqueeRect.y0,
            width: marqueeRect.x1 - marqueeRect.x0, height: marqueeRect.y1 - marqueeRect.y0,
          }}
        />
      )}

      {menu && menu.markerId && (() => {
        const m = (doc.markers ?? []).find((x) => x.id === menu.markerId);
        if (!m) return null;
        return (
          <div className="context-menu marker-context-menu" data-testid="marker-context-menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 220) }} onClick={(e) => e.stopPropagation()}>
            <div className="ctx-title">标记 · {m.label.slice(0, 18)}</div>
            <button onClick={() => { useStore.getState().setPlaying(false); useStore.getState().setPlayhead(m.time); setMenu(null); }}>跳转到此标记</button>
            <button onClick={() => { setEditMarker({ id: m.id, label: m.label, color: m.color || '#bf5af2', time: m.time }); setMenu(null); }}>编辑标记…</button>
            <button className="ctx-danger" data-testid="marker-menu-delete" onClick={() => { useStore.getState().commit([{ type: 'marker.remove', id: m.id }]); setMenu(null); }}>删除标记</button>
            {(doc.markers?.length ?? 0) > 1 && (
              <button className="ctx-danger" onClick={() => {
                const ids = (doc.markers ?? []).map((x) => x.id);
                useStore.getState().commit(ids.map((id) => ({ type: 'marker.remove' as const, id })));
                setMenu(null);
              }}>清除全部标记（{doc.markers!.length} 个）</button>
            )}
          </div>
        );
      })()}

      {menu && menu.clipId && (() => {
        const it = doc.items.find((x) => x.id === menu.clipId);
        if (!it) return null;
        return (
          <div className="context-menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 220) }} onClick={(e) => e.stopPropagation()}>
            <div className="ctx-title">{it.name.slice(0, 22)}</div>
            {it.kind === 'caption' && (
              <button data-testid="clip-menu-edit-caption" onClick={() => { setEditCap({ id: it.id, text: it.text || it.name }); setMenu(null); }}>编辑字幕文字</button>
            )}
            <button onClick={() => { useStore.getState().commit([{ type: 'clip.split', id: it.id, at: playhead }]); setMenu(null); }}>在播放头处切分</button>
            {it.kind === 'video' && it.speed !== 0 && (
              <button onClick={() => { useStore.getState().commit([{ type: 'clip.freeze', id: it.id, at: it.start + 0.05 < playhead && playhead < endOf(it) - 0.05 ? playhead : it.start + it.duration / 2, duration: 2 }]); setMenu(null); }}>插入 2 秒定格画面</button>
            )}
            <button onClick={() => { useStore.getState().commit([{ type: 'marker.add', marker: { time: playhead, label: `标记 ${(doc.markers?.length ?? 0) + 1}` } }]); setMenu(null); }}>在播放头处打标记</button>
            <button onClick={() => { useStore.getState().commit([{ type: 'clip.remove', id: it.id, ripple: useStore.getState().magnetic }]); setMenu(null); }}>删除片段（磁吸跟随开关）</button>
            {it.speed !== 0 && <button onClick={() => { useStore.getState().commit([{ type: 'clip.retime', id: it.id, speed: it.speed === 1 ? 1.5 : 1 }]); setMenu(null); }}>{it.speed === 1 ? '设为 1.5 倍速' : '恢复 1.0 倍速'}</button>}
          </div>
        );
      })()}

      {editMarker && (
        <div className="mini-modal-backdrop modal-backdrop-anim" onClick={() => setEditMarker(null)}>
          <div className="mini-modal modal-card-anim" onClick={(e) => e.stopPropagation()}>
            <h4>编辑标记（第 {editMarker.time.toFixed(2)} 秒）</h4>
            <input autoFocus value={editMarker.label} onChange={(e) => setEditMarker({ ...editMarker, label: e.target.value })} onKeyDown={(e) => {
              if (e.key === 'Enter' && editMarker.label.trim()) {
                useStore.getState().commit([{ type: 'marker.update', id: editMarker.id, patch: { label: editMarker.label, color: editMarker.color } }]);
                setEditMarker(null);
              }
            }} />
            <div className="marker-color-row">
              {['#bf5af2', '#0a84ff', '#30d158', '#ff9f0a', '#ff453a', '#64d2ff'].map((c) => (
                <button key={c} type="button" className={`color-dot ${editMarker.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setEditMarker({ ...editMarker, color: c })} aria-label={`颜色 ${c}`} />
              ))}
            </div>
            <div className="mini-modal-btns">
              <button className="btn btn-sm btn-danger" onClick={() => { useStore.getState().commit([{ type: 'marker.remove', id: editMarker.id }]); setEditMarker(null); }}>删除标记</button>
              <button className="btn btn-sm btn-secondary" onClick={() => setEditMarker(null)}>取消</button>
              <button className="btn btn-primary btn-sm" onClick={() => { useStore.getState().commit([{ type: 'marker.update', id: editMarker.id, patch: { label: editMarker.label, color: editMarker.color } }]); setEditMarker(null); }}>保存</button>
            </div>
          </div>
        </div>
      )}

      {editCap && (
        <div className="mini-modal-backdrop modal-backdrop-anim" onClick={() => setEditCap(null)}>
          <div className="mini-modal modal-card-anim" onClick={(e) => e.stopPropagation()}>
            <h4>编辑字幕</h4>
            <input autoFocus value={editCap.text} onChange={(e) => setEditCap({ ...editCap, text: e.target.value })} onKeyDown={(e) => {
              if (e.key === 'Enter' && editCap.text.trim()) {
                useStore.getState().commit([{ type: 'clip.updateText', id: editCap.id, text: editCap.text }]);
                setEditCap(null);
              }
            }} />
            <div className="mini-modal-btns">
              <button className="btn btn-sm btn-secondary" onClick={() => setEditCap(null)}>取消</button>
              <button className="btn btn-primary btn-sm" onClick={() => {
                useStore.getState().commit([{ type: 'clip.updateText', id: editCap.id, text: editCap.text }]);
                setEditCap(null);
              }}>保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
