import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { streamUrlForPath } from '../api';
import { endOf, formatTimecode, getMainTrackId, itemsOnTrack, timelineDuration } from '../../../shared/types';
import { timelineToSource } from '../../../shared/transcript';
import { IconChevronUp, IconPause, IconPlay, IconToStart } from './Icons';

export function ReviewPlayer() {
  const doc = useStore((s) => s.history.present);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const previewOverride = useStore((s) => s.previewOverride);
  const auditRange = useStore((s) => s.auditRange);
  const previewCutRanges = useStore((s) => s.previewCutRanges);
  const setPlayhead = useStore((s) => s.setPlayhead);
  const setPlaying = useStore((s) => s.setPlaying);

  const [showSubs, setShowSubs] = useState(true);
  const [rate, setRate] = useState(1);
  const [videoReady, setVideoReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const mainId = getMainTrackId(doc);
  const mainItems = mainId ? itemsOnTrack(doc, mainId).filter((it) => it.kind === 'video') : [];
  const total = timelineDuration(doc);
  const activeItem = mainItems.find((it) => playhead >= it.start - 1e-4 && playhead < endOf(it) - 1e-4);
  const asset = activeItem?.assetId ? doc.assets.find((a) => a.id === activeItem.assetId) : undefined;
  const videoUrl = asset && asset.kind === 'video' ? streamUrlForPath(asset.path) : '';
  const trackMuted = activeItem ? Boolean(doc.tracks[activeItem.track]?.muted) : false;

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoUrl) { setVideoReady(false); return; }
    setVideoReady(false);
    el.onloadedmetadata = () => {
      setVideoReady(true);
      const s = useStore.getState();
      const cur = s.history.present.items.find((it) => it.track === getMainTrackId(s.history.present) && s.playhead >= it.start - 1e-4 && s.playhead < endOf(it));
      if (cur) {
        try { el.currentTime = cur.srcIn + (s.playhead - cur.start) * cur.speed; } catch { /* ignore */ }
        if (s.playing) el.play().catch(() => undefined);
      }
    };
  }, [videoUrl]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoUrl) return;
    const expected = activeItem
      ? (activeItem.speed === 0 ? activeItem.srcIn : activeItem.srcIn + (playhead - activeItem.start) * activeItem.speed)
      : 0;
    try { el.playbackRate = activeItem ? (activeItem.speed || 1) * rate : 1; } catch { /* ignore */ }
    el.muted = trackMuted || !activeItem || Boolean(activeItem.speed === 0);
    if (activeItem && (Math.abs(el.currentTime - expected) > (playing ? 0.28 : 0.04))) {
      try { el.currentTime = expected; } catch { /* ignore */ }
    }
    if (playing && activeItem) {
      if (el.paused) el.play().catch(() => undefined);
    } else if (!el.paused) {
      el.pause();
    }
  }, [playhead, playing, videoUrl, activeItem?.id, activeItem?.start, activeItem?.srcIn, activeItem?.speed, trackMuted, rate, previewOverride]);

  useEffect(() => {
    if (!playing || previewOverride) return;
    let raf = 0;
    let last = performance.now();
    let lastPaint = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const s = useStore.getState();
      let next = s.playhead + dt * rate;
      const dur = timelineDuration(s.doc());

      if (s.auditRange && next >= s.auditRange.end) {
        s.setPlayhead(s.auditRange.end);
        s.setPlaying(false);
        s.clearAuditRange();
        return;
      }
      if (s.previewCutRanges) {
        for (const r of s.previewCutRanges) {
          if (next >= r.start && next < r.end - 1e-4) {
            next = r.end;
            break;
          }
        }
      }
      if (next >= dur) {
        s.setPlayhead(dur);
        s.setPlaying(false);
        s.clearAuditRange();
        s.stopPreviewCuts();
        return;
      }
      if (now - lastPaint >= 33) {
        s.setPlayhead(next);
        lastPaint = now;
      } else {
        useStore.setState({ playhead: next });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, previewOverride, rate]);

  const togglePlay = () => {
    const s = useStore.getState();
    s.stopPreviewCuts();
    s.clearAuditRange();
    if (s.playhead >= total - 0.1) s.setPlayhead(0);
    s.setPlaying(!s.playing);
  };

  const srcAtPlayhead = mainId ? timelineToSource(doc, mainId, playhead) : null;
  const currentSeg = srcAtPlayhead !== null
    ? (doc.transcript ?? []).find((seg) => srcAtPlayhead >= seg.start - 0.05 && srcAtPlayhead <= seg.end + 0.05)
    : undefined;

  return (
    <section className="preview-panel review-player" data-area="预览区">
      <div className="panel-header preview-header">
        <div className="panel-title">
          <div className="segment-group panel-mode-seg">
            <button className="seg-btn" onClick={() => useStore.getState().setPreviewMode('canvas')} data-testid="preview-mode-canvas">画布</button>
            <button className="seg-btn seg-active" data-testid="preview-mode-review">审片</button>
          </div>
        </div>
        <div className="review-header-tools" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className={`glass-pill ${showSubs ? 'glass-pill-active' : ''}`} onClick={() => setShowSubs(!showSubs)} title="在预览画面显示文稿字幕（不影响导出）">
            字幕
          </button>
          <button className="collapse-arrow-btn" onClick={() => useStore.getState().togglePanel('preview')} title="收起预览区为窄横条" aria-label="收起预览区" data-testid="collapse-preview-btn">
            <IconChevronUp size={15} />
          </button>
        </div>
      </div>

      <div className="preview-stage-wrap review-stage-wrap">
        <div className="preview-stage review-stage">
          {previewOverride ? (
            <video key={previewOverride.url} src={previewOverride.url} controls autoPlay style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          ) : (
            <>
              {videoUrl ? (
                <video ref={videoRef} src={videoUrl} playsInline style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', opacity: activeItem ? 1 : 0 }} />
              ) : null}
              {!activeItem && (
                <div className="review-empty-frame">
                  <p>{mainItems.length ? '此处为时间轴空隙' : '时间轴上还没有素材'}</p>
                  <span>{mainItems.length ? '点击左侧文稿或移动播放头继续预览' : '在左侧载入示例，或点击右上角「导入」添加素材'}</span>
                </div>
              )}
              {showSubs && currentSeg && (
                <div className="review-subtitle-overlay" data-testid="review-subtitle">{currentSeg.text}</div>
              )}
              {previewCutRanges && (
                <div className="review-preview-banner">
                  <span>正在预演删减效果（时间轴未修改）</span>
                  <button className="btn btn-xs btn-secondary" onClick={() => { useStore.getState().stopPreviewCuts(); useStore.getState().setPlaying(false); }}>退出预演</button>
                </div>
              )}
              {auditRange && (
                <div className="review-preview-banner audit">
                  <span>正在试听（{auditRange.start.toFixed(1)}s – {auditRange.end.toFixed(1)}s）</span>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {!previewOverride ? (
        <div className="review-transport">
          <button className="icon-btn icon-btn-sm" onClick={() => { setPlaying(false); useStore.getState().stopPreviewCuts(); useStore.getState().clearAuditRange(); setPlayhead(0); }} title="回到开头">
            <IconToStart size={15} />
          </button>
          <button className="btn btn-primary btn-round-play" onClick={togglePlay} data-testid="review-play-btn" title="播放 / 暂停 (空格)">
            {playing ? <IconPause size={15} /> : <IconPlay size={15} />}
          </button>
          <span className="review-timecode">{formatTimecode(playhead, doc.fps)} <small>/ {formatTimecode(total, doc.fps)}</small></span>
          <div className="review-rate-group">
            {[1, 1.25, 1.5, 2].map((r) => (
              <button key={r} className={`seg-btn seg-sm ${rate === r ? 'seg-active' : ''}`} onClick={() => setRate(r)}>{r}x</button>
            ))}
          </div>
        </div>
      ) : (
        <div className="review-transport">
          <button className="btn btn-xs btn-secondary" onClick={() => useStore.getState().setPreviewOverride(null)}>返回时间轴画面</button>
          <span className="title-sub">{previewOverride.label}</span>
        </div>
      )}
      {videoUrl && !videoReady && <span style={{ display: 'none' }}>loading</span>}
    </section>
  );
}
