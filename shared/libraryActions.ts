import type { Action } from './actions';
import type { ClipItem, LibraryItem, MediaAsset, ProjectDoc, TrackId } from './types';
import { endOf, getMainTrackId, roundTime, uid } from './types';

export function libraryItemToMediaAsset(item: LibraryItem): MediaAsset {
  return {
    id: `libasset_${item.id}`,
    name: item.name,
    path: item.filePath || '',
    duration: item.duration || 5,
    width: item.width || 0,
    height: item.height || 0,
    fps: 30,
    hasAudio: item.hasAudio,
    kind: item.assetKind,
    thumbUrl: item.thumbUrl,
  };
}

export interface UseLibraryOptions {
  target: 'timeline' | 'selection';
  selectedIds?: string[];
  start?: number;
  duration?: number;
  trackId?: TrackId;
  playhead?: number;
  /** 拖到预览区放下时的画布坐标（元素原框中心点） */
  pos?: { x: number; y: number };
}

function ensureCompatibleTrack(doc: ProjectDoc, kind: 'video' | 'audio' | 'caption', preferTrackId: TrackId | undefined, forceOverlay: boolean): { trackId: TrackId; actions: Action[] } {
  if (!forceOverlay && preferTrackId && doc.tracks[preferTrackId] && doc.tracks[preferTrackId].kind === kind && !doc.tracks[preferTrackId].locked) {
    return { trackId: preferTrackId, actions: [] };
  }
  if (kind === 'caption') {
    const existing = doc.trackOrder.find((id) => doc.tracks[id]?.kind === 'caption' && !doc.tracks[id]?.locked);
    if (existing) return { trackId: existing, actions: [] };
    const id = uid('track');
    return { trackId: id, actions: [{ type: 'track.create', id, kind: 'caption', name: '字幕轨' }] };
  }
  if (kind === 'audio') {
    const existing = doc.trackOrder.find((id) => doc.tracks[id]?.kind === 'audio' && !doc.tracks[id]?.locked);
    if (existing) return { trackId: existing, actions: [] };
    const id = uid('track');
    return { trackId: id, actions: [{ type: 'track.create', id, kind: 'audio', name: '音频轨' }] };
  }
  // 视频或贴纸：贴纸或拖到预览区的视频默认叠在主轨上方的叠加轨（不抢主轨位置）
  const mainId = getMainTrackId(doc);
  if (forceOverlay) {
    const above = doc.trackOrder.filter((id) => doc.tracks[id]?.kind === 'video' && id !== mainId && !doc.tracks[id]?.locked);
    if (above.length) return { trackId: above[above.length - 1], actions: [] };
    const id = uid('track');
    return { trackId: id, actions: [{ type: 'track.create', id, kind: 'video', name: '叠加轨' }] };
  }
  if (mainId) return { trackId: mainId, actions: [] };
  const id = uid('track');
  return { trackId: id, actions: [{ type: 'track.create', id, kind: 'video', name: '视频轨' }] };
}

/** 文件类素材（视频/音频/贴纸图片）放到轨道或预览区落点的统一转换 */
export function mediaAssetToActions(asset: MediaAsset, doc: ProjectDoc, opts: UseLibraryOptions = { target: 'timeline' }): Action[] {
  const kind: 'video' | 'audio' = asset.kind === 'audio' ? 'audio' : 'video';
  const isSticker = asset.kind === 'image';
  const defaultDur = isSticker ? 4 : Math.min(asset.duration || 4, 30);
  const duration = Math.max(0.2, roundTime(opts.duration ?? defaultDur));

  // 先确定期望的出现时间 start（拖放/音频按播放头落点向下取整到毫秒，保证素材一定覆盖当前帧）
  const explicitStart = opts.start !== undefined ? Math.max(0, roundTime(opts.start)) : undefined;
  const playheadFloor = Math.max(0, Math.floor((opts.playhead ?? 0) * 1000 + 1e-6) / 1000);
  const trackActions: Action[] = [];
  let trackId: TrackId | undefined;

  if (opts.pos) {
    // 拖到预览画面：保证素材在当前播放头时刻出现在落点，绝不被挤到不可见的时间点
    const posStart = explicitStart ?? playheadFloor;
    if (kind === 'audio') {
      const freeAudio = doc.trackOrder.find((tid) => doc.tracks[tid]?.kind === 'audio' && !doc.tracks[tid]?.locked &&
        !doc.items.some((it) => it.track === tid && it.start < posStart + duration - 1e-6 && endOf(it) > posStart + 1e-6));
      if (freeAudio) trackId = freeAudio;
      else {
        trackId = uid('track');
        trackActions.push({ type: 'track.create', id: trackId, kind: 'audio', name: '音频轨' });
      }
    } else {
      const mainTrackNow = getMainTrackId(doc);
      const freeOverlay = doc.trackOrder.find((tid) => doc.tracks[tid]?.kind === 'video' && tid !== mainTrackNow && !doc.tracks[tid]?.hidden && !doc.tracks[tid]?.locked &&
        !doc.items.some((it) => it.track === tid && it.start < posStart + duration - 1e-6 && endOf(it) > posStart + 1e-6));
      if (freeOverlay) trackId = freeOverlay;
      else {
        trackId = uid('track');
        trackActions.push({ type: 'track.create', id: trackId, kind: 'video', name: '叠加轨' });
      }
    }
  } else {
    const trackRes = ensureCompatibleTrack(doc, kind, opts.trackId, isSticker);
    trackId = trackRes.trackId;
    trackActions.push(...trackRes.actions);
  }

  const start: number = explicitStart ?? (kind === 'audio' || opts.pos
    ? playheadFloor
    : roundTime(doc.items.filter((it) => it.track === trackId).reduce((m, it) => Math.max(m, endOf(it)), 0)));

  const hasAsset = doc.assets.some((a) => a.id === asset.id);
  const assetActions: Action[] = hasAsset ? [] : [{ type: 'assets.add', assets: [asset] }];

  const item: Omit<import('./types').ClipItem, 'id'> & { id?: string } = {
    track: trackId!, kind, assetId: asset.id, name: asset.name,
    start, duration, srcIn: 0, speed: 1,
  };
  if (opts.pos) {
    item.x = roundTime(opts.pos.x);
    item.y = roundTime(opts.pos.y);
    item.scale = isSticker ? 0.6 : 0.5;
  }

  return [...trackActions, ...assetActions, { type: 'clip.add', item, ripple: false }];
}

/** 把素材中心条目转换为当前工程的标准 Action[]（手动点击/拖放与 AI 工具共用） */
export function libraryItemToActions(item: LibraryItem, doc: ProjectDoc, opts: UseLibraryOptions): Action[] {
  if (item.kind === 'file' && item.filePath) {
    return mediaAssetToActions(libraryItemToMediaAsset(item), doc, opts);
  }

  const actions: Action[] = [];
  const playheadFloor = Math.max(0, Math.floor((opts.playhead ?? 0) * 1000 + 1e-6) / 1000);
  const selectedTargets: ClipItem[] = opts.target === 'selection' && opts.selectedIds?.length
    ? doc.items.filter((it) => opts.selectedIds!.includes(it.id))
    : [];
  const mainId = getMainTrackId(doc);

  if (item.category === 'text') {
    const preset = item.preset ?? {};
    const text = String(preset.text || item.name);
    const tr = ensureCompatibleTrack(doc, 'caption', opts.trackId, false);
    const trackId = tr.trackId;
    actions.push(...tr.actions);

    const posPatch = opts.pos
      ? { x: roundTime(opts.pos.x), y: roundTime(opts.pos.y) }
      : undefined;
    const patchStyle = {
      textColor: typeof preset.textColor === 'string' ? preset.textColor : undefined,
      fontSize: typeof preset.fontSize === 'number' ? preset.fontSize : undefined,
      ...posPatch,
    };

    if (selectedTargets.length && !opts.pos) {
      for (const target of selectedTargets) {
        const capId = uid('cap');
        actions.push({ type: 'clip.caption', id: capId, trackId, start: target.start, duration: Math.min(target.duration, Number(preset.duration ?? 3.5)), text });
        actions.push({ type: 'clip.patch', id: capId, patch: patchStyle });
      }
    } else {
      const capId = uid('cap');
      const start = opts.start !== undefined ? Math.max(0, roundTime(opts.start)) : playheadFloor;
      actions.push({ type: 'clip.caption', id: capId, trackId, start, duration: Number(preset.duration ?? 3.5), text });
      actions.push({ type: 'clip.patch', id: capId, patch: patchStyle });
    }
    return actions;
  }

  const targets = selectedTargets.length ? selectedTargets : doc.items.filter((it) => it.track === mainId);
  for (const target of targets) {
    if (item.category === 'transition') {
      const preset = item.preset ?? {};
      actions.push({
        type: 'clip.patch',
        id: target.id,
        patch: {
          transitionIn: {
            type: String(preset.transitionType || 'dissolve'),
            duration: Math.min(target.duration / 2, Number(preset.duration ?? 0.5)),
          },
        },
      });
    } else if (item.category === 'animation') {
      actions.push({ type: 'clip.patch', id: target.id, patch: { anim: String((item.preset ?? {}).anim || 'zoom-in') } });
    } else if (item.category === 'effect') {
      actions.push({ type: 'clip.patch', id: target.id, patch: { effect: String((item.preset ?? {}).filter || 'grayscale') } });
    }
  }
  return actions;
}
