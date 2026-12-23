import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { streamUrlForPath } from '../api';
import { endOf, formatTimecode, timelineDuration } from '../../../shared/types';
import type { ClipItem, ProjectDoc } from '../../../shared/types';
import {
  captionFontSizeCanvas, computeLayerGeometry, getActivePreviewLayers, resolveTransform,
  type CropRect,
} from '../../../shared/transform';
import { applyAssetDrop } from '../utils/dropHelper';
import { hasAssetDragData, readAssetDragData } from '../utils/dnd';
import { IconChevronUp, IconFilm, IconPause, IconPlay, IconSkipBack, IconSkipForward, IconToStart } from './Icons';

function syncMediaElement(v: HTMLVideoElement | null, item: ClipItem, playhead: number, playing: boolean, muted: boolean, forceSeek = false) {
  if (!v) return;
  const isFreeze = item.speed === 0;
  const expected = isFreeze ? item.srcIn : item.srcIn + (playhead - item.start) * item.speed;
  try { v.playbackRate = isFreeze ? 1 : item.speed || 1; } catch { /* 忽略 */ }
  v.muted = muted || isFreeze;
  const threshold = isFreeze ? 0.035 : playing ? 0.25 : 0.05;
  if (forceSeek || Math.abs(v.currentTime - expected) > threshold) {
    try { v.currentTime = expected; } catch { /* 元数据未就绪 */ }
  }
  if (playing && !isFreeze) {
    if (v.paused) v.play().catch(() => undefined);
  } else if (!v.paused) {
    v.pause();
  }
}

function fxClass(item: ClipItem): string {
  return `fx-${item.effect ?? 'none'} anim-${item.anim ?? 'none'}`;
}

type HandleFn = (e: React.PointerEvent, item: ClipItem, handle: string) => void;

function CropOverlay({ fullLeft, fullTop, g, stageScale, item, onHandleDown }: {
  fullLeft: number; fullTop: number;
  g: ReturnType<typeof computeLayerGeometry>;
  stageScale: number;
  item: ClipItem;
  onHandleDown: HandleFn;
}) {
  return (
    <div
      className="pv-crop-frame"
      data-testid="crop-frame"
      style={{
        left: (g.left - fullLeft) * stageScale,
        top: (g.top - fullTop) * stageScale,
        width: g.width * stageScale,
        height: g.height * stageScale,
      }}
    >
      {(['l', 'r', 't', 'b'] as const).map((edge) => (
        <div key={edge} className={`pv-crop-handle ch-${edge}`} data-handle={`crop-${edge}`} onPointerDown={(e) => onHandleDown(e, item, `crop-${edge}`)} title="拖动裁切画面边缘" />
      ))}
    </div>
  );
}

function ScaleHandles({ item, onHandleDown }: { item: ClipItem; onHandleDown: HandleFn }) {
  return (
    <>
      {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
        <div key={c} className={`pv-scale-handle sh-${c}`} data-handle={`scale-${c}`} onPointerDown={(e) => onHandleDown(e, item, `scale-${c}`)} title="拖动缩放画面大小" />
      ))}
    </>
  );
}

interface LayerBoxProps {
  doc: ProjectDoc;
  item: ClipItem;
  playhead: number;
  playing: boolean;
  stageScale: number;
  zIndex: number;
  selected: boolean;
  cropMode: boolean;
  onDown: (e: React.PointerEvent, item: ClipItem) => void;
  onHandleDown: HandleFn;
}

function MediaLayerBox({ doc, item, playhead, playing, stageScale, zIndex, selected, cropMode, onDown, onHandleDown }: LayerBoxProps) {
  const vRef = useRef<HTMLVideoElement>(null);
  const asset = item.assetId ? doc.assets.find((a) => a.id === item.assetId) : undefined;
  const tr = doc.tracks[item.track];
  const g = computeLayerGeometry(doc, item);
  const fullG = cropMode ? computeLayerGeometry(doc, { ...item, crop: { l: 0, t: 0, r: 0, b: 0 } }) : null;

  const videoUrl = asset && asset.kind === 'video' ? streamUrlForPath(asset.path) : '';
  useEffect(() => {
    if (!videoUrl || !vRef.current) return;
    const el = vRef.current;
    el.onloadedmetadata = () => syncMediaElement(el, item, useStore.getState().playhead, useStore.getState().playing, Boolean(tr?.muted || tr?.hidden), true);
  }, [videoUrl]);

  useEffect(() => {
    if (videoUrl) syncMediaElement(vRef.current, item, playhead, playing, Boolean(tr?.muted || tr?.hidden));
  }, [videoUrl, item.id, item.srcIn, item.speed, item.start, playhead, playing, tr?.muted, tr?.hidden]);

  if (!asset) return null;

  const boxStyle: React.CSSProperties = fullG
    ? { left: fullG.left * stageScale, top: fullG.top * stageScale, width: fullG.width * stageScale, height: fullG.height * stageScale, zIndex: zIndex + 60 }
    : { left: g.left * stageScale, top: g.top * stageScale, width: Math.max(2, g.width * stageScale), height: Math.max(2, g.height * stageScale), zIndex };

  return (
    <div
      className={`pv-media-box ${selected ? 'pv-selected' : ''} ${cropMode ? 'pv-crop-mode' : ''}`}
      data-preview-layer="media"
      data-layer-id={item.id}
      style={boxStyle}
      onPointerDown={(e) => onDown(e, item)}
      title="拖动调整画面位置，选中后拉四角缩放"
    >
      {asset.kind === 'image'
        ? <img src={streamUrlForPath(asset.path)} className={fxClass(item)} style={{ width: '100%', height: '100%', display: 'block' }} alt={item.name} draggable={false} />
        : <video ref={vRef} src={videoUrl} className={fxClass(item)} playsInline style={{ width: '100%', height: '100%', display: 'block' }} />}

      {fullG ? (
        <CropOverlay fullLeft={fullG.left} fullTop={fullG.top} g={g} stageScale={stageScale} item={item} onHandleDown={onHandleDown} />
      ) : selected ? (
        <ScaleHandles item={item} onHandleDown={onHandleDown} />
      ) : null}
    </div>
  );
}

type CanvasDrag =
  | { kind: 'move'; itemId: string; startX: number; startY: number; initX: number; initY: number; stageScale: number }
  | { kind: 'scale'; itemId: string; startX: number; startY: number; initScale: number; dirX: number; dirY: number }
  | { kind: 'crop'; itemId: string; edge: 'l' | 'r' | 't' | 'b'; startX: number; startY: number; initCrop: CropRect; spanX: number; spanY: number; stageScale: number };

export function PreviewPanel() {
  const doc = useStore((s) => s.history.present);
  const draft = useStore((s) => s.draft);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const previewOverride = useStore((s) => s.previewOverride);
  const setPlayhead = useStore((s) => s.setPlayhead);
  const setPlaying = useStore((s) => s.setPlaying);

  const activeDoc = draft ? draft.after : doc;
  const W = activeDoc.width || 1280;
  const H = activeDoc.height || 720;
  const totalDuration = timelineDuration(activeDoc);
  const layers = useMemo(() => getActivePreviewLayers(activeDoc, playhead), [activeDoc, playhead]);

  const stageRef = useRef<HTMLDivElement>(null);
  const [stageScale, setStageScale] = useState(0.5);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [cropTargetId, setCropTargetId] = useState<string | null>(null);
  const [editCap, setEditCap] = useState<{ id: string; text: string } | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [loadedBgUrl, setLoadedBgUrl] = useState('');

  const dragRef = useRef<CanvasDrag | null>(null);
  const bgVideoRef = useRef<HTMLVideoElement>(null);
  const autoCutLastRef = useRef<number | null>(null);
  const toolMode = useStore((s) => s.toolMode);

  const bgItem = layers.background;
  const bgAsset = bgItem?.assetId ? activeDoc.assets.find((a) => a.id === bgItem.assetId) : undefined;
  const bgVideoUrl = bgAsset && bgAsset.kind === 'video' ? streamUrlForPath(bgAsset.path) : '';

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) setStageScale(r.width / W);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W]);

  useEffect(() => {
    const el = bgVideoRef.current;
    if (!el || !bgVideoUrl || !bgItem) return;
    if (loadedBgUrl !== bgVideoUrl) {
      el.src = bgVideoUrl;
      el.load();
      el.onloadedmetadata = () => {
        const s = useStore.getState();
        syncMediaElement(el, bgItem, s.playhead, s.playing, Boolean(activeDoc.tracks[bgItem.track]?.muted || activeDoc.tracks[bgItem.track]?.hidden), true);
      };
      setLoadedBgUrl(bgVideoUrl);
    } else {
      syncMediaElement(el, bgItem, playhead, playing, Boolean(activeDoc.tracks[bgItem.track]?.muted || activeDoc.tracks[bgItem.track]?.hidden));
    }
  }, [bgVideoUrl, loadedBgUrl, bgItem?.id, bgItem?.srcIn, bgItem?.speed, bgItem?.start, playhead, playing, previewOverride]);

  useEffect(() => {
    if (!playing || previewOverride) return;
    let raf = 0;
    let last = performance.now();
    let lastPaint = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const s = useStore.getState();
      const d = s.draft ? s.draft.after : s.history.present;
      const next = s.playhead + dt;
      const dur = timelineDuration(d);
      if (next >= dur) {
        s.setPlayhead(dur);
        s.setPlaying(false);
        return;
      }
      if (now - lastPaint >= 33) {
        s.setPlayhead(next);
        lastPaint = now;
      } else {
        useStore.setState({ playhead: next });
      }
      const latest = useStore.getState();
      if (!latest.draft && latest.toolMode === 'auto-cut' && latest.playing) {
        const fps = d.fps || 30;
        const frameAt = Math.round(next * fps) / fps;
        if (autoCutLastRef.current === null) autoCutLastRef.current = next;
        if (frameAt - autoCutLastRef.current >= latest.autoCutInterval - 1e-3) {
          const docNow = latest.doc();
          const targets = docNow.items.filter((it) => {
            const tr = docNow.tracks[it.track];
            return it.kind === 'video' && tr && !tr.hidden && !tr.locked && it.start + 0.05 < frameAt && it.start + it.duration - 0.05 > frameAt;
          });
          if (targets.length) latest.commit(targets.map((it) => ({ type: 'clip.split' as const, id: it.id, at: frameAt })));
          autoCutLastRef.current = frameAt;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, previewOverride]);

  useEffect(() => {
    autoCutLastRef.current = toolMode === 'auto-cut' ? useStore.getState().playhead : null;
  }, [toolMode]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const s = useStore.getState();
      if (d.kind === 'move') {
        const dx = (e.clientX - d.startX) / d.stageScale;
        const dy = (e.clientY - d.startY) / d.stageScale;
        s.commit([{ type: 'clip.patch', id: d.itemId, patch: { x: Math.round((d.initX + dx) * 10) / 10, y: Math.round((d.initY + dy) * 10) / 10 } }]);
      } else if (d.kind === 'scale') {
        const dx = (e.clientX - d.startX) * d.dirX;
        const dy = (e.clientY - d.startY) * d.dirY;
        const nextScale = Math.max(0.15, Math.min(4, Math.round(d.initScale * (1 + (dx + dy) / 360) * 100) / 100));
        s.commit([{ type: 'clip.patch', id: d.itemId, patch: { scale: nextScale } }]);
      } else if (d.kind === 'crop') {
        const dx = (e.clientX - d.startX) / d.stageScale;
        const dy = (e.clientY - d.startY) / d.stageScale;
        const c = { ...d.initCrop };
        if (d.edge === 'l') c.l = d.initCrop.l + dx / d.spanX;
        if (d.edge === 'r') c.r = d.initCrop.r - dx / d.spanX;
        if (d.edge === 't') c.t = d.initCrop.t + dy / d.spanY;
        if (d.edge === 'b') c.b = d.initCrop.b - dy / d.spanY;
        c.l = Math.max(0, Math.min(0.45, c.l));
        c.r = Math.max(0, Math.min(0.45, c.r));
        c.t = Math.max(0, Math.min(0.45, c.t));
        c.b = Math.max(0, Math.min(0.45, c.b));
        if (c.l + c.r > 0.85) { if (d.edge === 'l') c.l = 0.85 - c.r; else c.r = 0.85 - c.l; }
        if (c.t + c.b > 0.85) { if (d.edge === 't') c.t = 0.85 - c.b; else c.b = 0.85 - c.t; }
        s.commit([{ type: 'clip.patch', id: d.itemId, patch: { crop: { l: c.l, t: c.t, r: c.r, b: c.b } } }]);
      }
    };
    const onUp = () => {
      if (dragRef.current) useStore.getState().endGesture();
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const guardEdit = (): boolean => {
    if (draft) {
      useStore.getState().showNotice('正在预览 AI 草案，请先「应用」或「放弃」方案后再手动摆画面');
      return false;
    }
    return true;
  };

  const onElementDown = (e: React.PointerEvent, item: ClipItem) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setFocusedId(item.id);
    setSelectedSingleIfNeeded(item.id);
    if (!guardEdit()) return;
    if (activeDoc.tracks[item.track]?.locked || cropTargetId === item.id) return;
    if (cropTargetId && item.id !== cropTargetId) setCropTargetId(null);

    const st = useStore.getState();
    st.beginGesture();
    st.setPlaying(false);
    const t = resolveTransform(doc, item);
    const ratioNow = stageRef.current ? stageRef.current.getBoundingClientRect().width / W : stageScale;
    dragRef.current = { kind: 'move', itemId: item.id, startX: e.clientX, startY: e.clientY, initX: t.x, initY: t.y, stageScale: ratioNow };
  };

  const onHandleDown: HandleFn = (e, item, handle) => {
    e.stopPropagation();
    e.preventDefault();
    if (!guardEdit()) return;
    if (activeDoc.tracks[item.track]?.locked) return;
    const st = useStore.getState();
    st.beginGesture();
    st.setPlaying(false);
    const t = resolveTransform(doc, item);
    const ratioNow = stageRef.current ? stageRef.current.getBoundingClientRect().width / W : stageScale;

    if (handle.startsWith('scale-')) {
      const c = handle.slice(6);
      const dirX = c.includes('l') ? -1 : 1;
      const dirY = c.includes('t') ? -1 : 1;
      dragRef.current = { kind: 'scale', itemId: item.id, startX: e.clientX, startY: e.clientY, initScale: t.scale, dirX, dirY };
    } else if (handle.startsWith('crop-')) {
      const edge = handle.slice(5) as 'l' | 'r' | 't' | 'b';
      const fullG = computeLayerGeometry(doc, { ...item, crop: { l: 0, t: 0, r: 0, b: 0 } });
      dragRef.current = {
        kind: 'crop', itemId: item.id, edge, startX: e.clientX, startY: e.clientY,
        initCrop: { ...t.crop }, spanX: fullG.baseW * t.scale, spanY: fullG.baseH * t.scale, stageScale: ratioNow,
      };
    }
  };

  const focusedItem = focusedId ? activeDoc.items.find((it) => it.id === focusedId) : undefined;

  const toggleCropMode = () => {
    if (!focusedItem || focusedItem.kind !== 'video') return;
    setCropTargetId(cropTargetId === focusedItem.id ? null : focusedItem.id);
  };

  const resetTransform = () => {
    if (!focusedItem || !guardEdit()) return;
    const asset = focusedItem.assetId ? activeDoc.assets.find((a) => a.id === focusedItem.assetId) : undefined;
    const mainId = doc.trackOrder.filter((id) => doc.tracks[id]?.kind === 'video').pop();
    const isMain = focusedItem.track === mainId;
    const isSticker = asset?.kind === 'image';
    const scale = focusedItem.kind === 'caption' ? 1 : isSticker ? 0.6 : isMain ? 1 : 0.5;
    const x = focusedItem.kind === 'caption' ? W / 2 : isMain ? W / 2 : isSticker ? W * 0.5 : W * 0.78;
    const y = focusedItem.kind === 'caption' ? H * 0.85 : isMain ? H / 2 : isSticker ? H * 0.34 : H * 0.25;
    useStore.getState().commit([{ type: 'clip.patch', id: focusedItem.id, patch: { x, y, scale, crop: { l: 0, t: 0, r: 0, b: 0 } } }]);
  };

  const togglePlay = () => {
    if (previewOverride) {
      const v = document.querySelector('.preview-video-override') as HTMLVideoElement | null;
      if (v) { if (v.paused) v.play().catch(() => undefined); else v.pause(); }
      return;
    }
    if (playhead >= totalDuration - 0.05) setPlayhead(0);
    setPlaying(!playing);
  };

  const cutPoints = useMemo(() => {
    const pts = new Set<number>([0]);
    for (const tid of activeDoc.trackOrder) {
      if (activeDoc.tracks[tid]?.kind !== 'video') continue;
      for (const it of activeDoc.items.filter((x) => x.track === tid)) {
        pts.add(it.start);
        pts.add(endOf(it));
      }
    }
    return Array.from(pts).sort((a, b) => a - b);
  }, [activeDoc]);

  const jumpPrevCut = () => {
    const prev = [...cutPoints].reverse().find((p) => p < playhead - 0.05) ?? 0;
    setPlaying(false);
    setPlayhead(prev);
  };
  const jumpNextCut = () => {
    const next = cutPoints.find((p) => p > playhead + 0.05) ?? totalDuration;
    setPlaying(false);
    setPlayhead(next);
  };

  const bgGeo = bgItem ? computeLayerGeometry(activeDoc, bgItem) : null;
  const bgFullG = bgItem ? computeLayerGeometry(activeDoc, { ...bgItem, crop: { l: 0, t: 0, r: 0, b: 0 } }) : null;
  const hasAnyLayer = Boolean(bgItem || layers.overlays.length || layers.captions.length);

  return (
    <section className="preview-panel" data-area="预览区">
      <div className="panel-header">
        <div className="panel-title">
          <div className="segment-group panel-mode-seg">
            <button className="seg-btn seg-active" data-testid="preview-mode-canvas">画布</button>
            <button className="seg-btn" onClick={() => useStore.getState().setPreviewMode('review')} data-testid="preview-mode-review">审片</button>
          </div>
          {previewOverride ? (
            <span className="preview-badge preview-badge-file">正在查看：{previewOverride.label}</span>
          ) : draft ? (
            <span className="preview-badge preview-badge-draft">AI 草案预演</span>
          ) : null}
        </div>
        <div className="preview-header-actions" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {previewOverride && (
            <button className="btn btn-xs btn-secondary" onClick={() => useStore.getState().setPreviewOverride(null)}>返回时间轴预览</button>
          )}
          <button className="collapse-arrow-btn" onClick={() => useStore.getState().togglePanel('preview')} title="收起预览区为窄横条" aria-label="收起预览区" data-testid="collapse-preview-btn">
            <IconChevronUp size={15} />
          </button>
        </div>
      </div>

      <div className="preview-stage-wrap">
        <div
          ref={stageRef}
          className={`preview-stage ${dropActive ? 'pv-drop-active' : ''}`}
          style={{ aspectRatio: `${W} / ${H}` }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('pv-stage-bg')) {
              setFocusedId(null);
              setCropTargetId(null);
            }
          }}
          onDragOver={(e) => {
            if (!hasAssetDragData(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setDropActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropActive(false);
          }}
          onDrop={(e) => {
            if (!hasAssetDragData(e)) return;
            e.preventDefault();
            setDropActive(false);
            const payload = readAssetDragData(e);
            if (!payload || !stageRef.current) return;
            if (!guardEdit()) return;
            const rect = stageRef.current.getBoundingClientRect();
            const pos = { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * H };
            void applyAssetDrop(payload, { pos }).then((ok) => {
              if (ok && previewOverride) useStore.getState().setPreviewOverride(null);
            });
          }}
          data-testid="preview-stage"
        >
          {previewOverride ? (
            <video src={previewOverride.url} className="preview-video preview-video-override" controls autoPlay playsInline />
          ) : (
            <>
              <div className="pv-stage-bg" />
              {bgItem && bgGeo && bgFullG && bgAsset && (
                <div
                  className={`pv-media-box pv-bg-layer ${focusedId === bgItem.id ? 'pv-selected' : ''} ${cropTargetId === bgItem.id ? 'pv-crop-mode' : ''}`}
                  data-preview-layer="background"
                  data-layer-id={bgItem.id}
                  style={
                    cropTargetId === bgItem.id
                      ? { left: bgFullG.left * stageScale, top: bgFullG.top * stageScale, width: bgFullG.width * stageScale, height: bgFullG.height * stageScale, zIndex: 70 }
                      : { left: bgGeo.left * stageScale, top: bgGeo.top * stageScale, width: Math.max(2, bgGeo.width * stageScale), height: Math.max(2, bgGeo.height * stageScale), zIndex: 1 }
                  }
                  onPointerDown={(e) => onElementDown(e, bgItem)}
                  title="拖动调整画面位置，选中后拉四角缩放"
                >
                  {bgAsset.kind === 'image' ? (
                    <img src={streamUrlForPath(bgAsset.path)} className={fxClass(bgItem)} style={{ width: '100%', height: '100%', display: 'block' }} alt="" draggable={false} />
                  ) : (
                    <video
                      ref={bgVideoRef}
                      src={bgVideoUrl}
                      className={fxClass(bgItem)}
                      playsInline
                      style={{ width: '100%', height: '100%', display: 'block' }}
                      onError={() => { if (bgVideoUrl) setVideoError('当前素材编码预览不兼容，可正常剪辑与导出'); }}
                    />
                  )}
                  {focusedId === bgItem.id && cropTargetId === bgItem.id && (
                    <CropOverlay fullLeft={bgFullG.left} fullTop={bgFullG.top} g={bgGeo} stageScale={stageScale} item={bgItem} onHandleDown={onHandleDown} />
                  )}
                  {focusedId === bgItem.id && cropTargetId !== bgItem.id && (
                    <ScaleHandles item={bgItem} onHandleDown={onHandleDown} />
                  )}
                </div>
              )}

              {!bgItem && videoError && <div className="video-error-banner">{videoError}</div>}

              {layers.overlays.map((it, idx) => (
                <MediaLayerBox
                  key={it.id}
                  doc={activeDoc}
                  item={it}
                  playhead={playhead}
                  playing={playing}
                  stageScale={stageScale}
                  zIndex={10 + idx}
                  selected={focusedId === it.id}
                  cropMode={cropTargetId === it.id}
                  onDown={onElementDown}
                  onHandleDown={onHandleDown}
                />
              ))}

              {layers.captions.map((it) => {
                const cx = it.x ?? W / 2;
                const cy = it.y ?? H * 0.85;
                const fs = captionFontSizeCanvas(it) * stageScale;
                return (
                  <div
                    key={it.id}
                    className={`pv-caption-box ${focusedId === it.id ? 'pv-selected' : ''}`}
                    data-preview-layer="caption"
                    data-layer-id={it.id}
                    style={{ left: cx * stageScale, top: cy * stageScale, fontSize: fs, color: it.textColor || '#fff', zIndex: 90 }}
                    onPointerDown={(e) => onElementDown(e, it)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (guardEdit()) setEditCap({ id: it.id, text: it.text || it.name });
                    }}
                    title="拖动改变字幕位置，拖右下角缩放字号，双击改文字"
                  >
                    <span className="pv-caption-text">{it.text || it.name}</span>
                    {focusedId === it.id && (
                      <div className="pv-scale-handle sh-br" data-handle="caption-scale" onPointerDown={(e) => onHandleDown(e, it, 'scale-br')} title="拖动调整字号大小" />
                    )}
                  </div>
                );
              })}

              {!hasAnyLayer && (
                <div className="preview-black-hint">
                  <div className="black-icon-circle"><IconFilm size={26} /></div>
                  <p className="black-title">{doc.items.length === 0 ? '预览区 · 可直接编辑画面' : '当前时刻为黑场空隙'}</p>
                  <p className="black-sub">从左侧素材库把素材拖到这里，或点击右上角「导入」添加素材</p>
                </div>
              )}

              {dropActive && <div className="pv-drop-hint">松开鼠标，把素材放到这个位置</div>}

              {focusedItem && !previewOverride && (
                <div className="pv-float-tools" onPointerDown={(e) => e.stopPropagation()}>
                  <span className="pv-ft-label">
                    {focusedItem.kind === 'caption' ? '字幕' : focusedItem.id === bgItem?.id ? '主画面' : '叠加素材'}
                  </span>
                  {focusedItem.kind === 'video' && (
                    <button className={`btn btn-xs ${cropTargetId === focusedItem.id ? 'btn-primary' : 'btn-secondary'}`} onClick={toggleCropMode} data-testid="btn-crop-mode">
                      {cropTargetId === focusedItem.id ? '完成裁剪' : '画面裁剪'}
                    </button>
                  )}
                  <button className="btn btn-xs btn-secondary" onClick={resetTransform} data-testid="btn-reset-transform">复位</button>
                  {cropTargetId === focusedItem.id && <span className="pv-ft-tip">拖蓝框四边裁切</span>}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {!previewOverride && (
        <div className="preview-transport">
          <div className="transport-left">
            <button className="icon-btn transport-btn" onClick={() => { setPlaying(false); setPlayhead(0); }} title="回到开头" aria-label="回到开头"><IconToStart size={16} /></button>
            <button className="icon-btn transport-btn" onClick={jumpPrevCut} title="上一个剪切点" aria-label="上一个剪切点"><IconSkipBack size={16} /></button>
            <button className={`play-circle-btn ${playing ? 'playing' : ''}`} onClick={togglePlay} data-testid="play-btn" title="播放/暂停（空格）" aria-label="播放或暂停">
              {playing ? <IconPause size={16} /> : <IconPlay size={16} />}
            </button>
            <button className="icon-btn transport-btn" onClick={jumpNextCut} title="下一个剪切点" aria-label="下一个剪切点"><IconSkipForward size={16} /></button>
          </div>
          <div className="timecode-box">
            <span className="tc-current">{formatTimecode(playhead, activeDoc.fps)}</span>
            <span className="tc-sep">/</span>
            <span className="tc-total">{formatTimecode(totalDuration, activeDoc.fps)}</span>
          </div>
        </div>
      )}

      {editCap && (
        <div className="mini-modal-backdrop modal-backdrop-anim" onClick={() => setEditCap(null)}>
          <div className="mini-modal modal-card-anim" onClick={(e) => e.stopPropagation()}>
            <h4>修改字幕内容</h4>
            <input autoFocus value={editCap.text} onChange={(e) => setEditCap({ ...editCap, text: e.target.value })} onKeyDown={(e) => {
              if (e.key === 'Enter' && editCap.text.trim()) {
                useStore.getState().commit([{ type: 'clip.updateText', id: editCap.id, text: editCap.text }]);
                setEditCap(null);
              }
            }} />
            <div className="mini-modal-btns">
              <button className="btn btn-sm btn-secondary" onClick={() => setEditCap(null)}>取消</button>
              <button className="btn btn-primary btn-sm" onClick={() => { useStore.getState().commit([{ type: 'clip.updateText', id: editCap.id, text: editCap.text }]); setEditCap(null); }}>保存</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function setSelectedSingleIfNeeded(id: string) {
  const s = useStore.getState();
  if (!(s.selectedIds.length === 1 && s.selectedIds[0] === id)) s.setSelected([id]);
}
