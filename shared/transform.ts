import type { ClipItem, ProjectDoc } from './types';
import { endOf, getMainTrackId, itemsOnTrack } from './types';

export interface CropRect {
  l: number;
  t: number;
  r: number;
  b: number;
}

export interface ResolvedTransform {
  x: number;
  y: number;
  scale: number;
  crop: CropRect;
}

export interface LayerGeometry {
  left: number;
  top: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  scale: number;
  baseW: number;
  baseH: number;
  crop: CropRect;
}

export function resolveTransform(doc: ProjectDoc, item: ClipItem): ResolvedTransform {
  const W = doc.width || 1280;
  const H = doc.height || 720;
  if (item.kind === 'caption') {
    return {
      x: item.x ?? W / 2,
      y: item.y ?? H * 0.85,
      scale: item.scale ?? 1,
      crop: { l: 0, t: 0, r: 0, b: 0 },
    };
  }
  const asset = item.assetId ? doc.assets.find((a) => a.id === item.assetId) : undefined;
  const isSticker = asset?.kind === 'image';
  const isMain = item.track === getMainTrackId(doc);
  const defaultScale = item.scale ?? (isSticker ? 0.6 : isMain ? 1 : 0.5);
  return {
    x: item.x ?? (isMain ? W / 2 : isSticker ? W * 0.5 : W * 0.78),
    y: item.y ?? (isMain ? H / 2 : isSticker ? H * 0.34 : H * 0.25),
    scale: defaultScale,
    crop: {
      l: item.crop?.l ?? 0,
      t: item.crop?.t ?? 0,
      r: item.crop?.r ?? 0,
      b: item.crop?.b ?? 0,
    },
  };
}

/**
 * 预览 DOM 与 FFmpeg 导出共用的几何换算：
 * 输入为片段的画布变换参数，输出可见内容块在 W×H 画布上的左上角坐标与宽高。
 */
export function computeLayerGeometry(doc: ProjectDoc, item: ClipItem): LayerGeometry {
  const W = doc.width || 1280;
  const H = doc.height || 720;
  const t = resolveTransform(doc, item);
  const asset = item.assetId ? doc.assets.find((a) => a.id === item.assetId) : undefined;

  let baseW = W;
  let baseH = H;
  if (item.kind === 'video' && asset) {
    const isSticker = asset.kind === 'image';
    const aw = asset.width || (isSticker ? 300 : W);
    const ah = asset.height || (isSticker ? 300 : H);
    const fitScale = isSticker ? 1 : Math.min(W / aw, H / ah);
    baseW = aw * fitScale;
    baseH = ah * fitScale;
  }

  const cwFrac = Math.max(0.05, 1 - t.crop.l - t.crop.r);
  const chFrac = Math.max(0.05, 1 - t.crop.t - t.crop.b);
  const offX = ((t.crop.l - t.crop.r) / 2) * baseW * t.scale;
  const offY = ((t.crop.t - t.crop.b) / 2) * baseH * t.scale;
  const outW = baseW * cwFrac * t.scale;
  const outH = baseH * chFrac * t.scale;
  const cx = t.x + offX;
  const cy = t.y + offY;

  return {
    left: cx - outW / 2,
    top: cy - outH / 2,
    width: outW,
    height: outH,
    centerX: cx,
    centerY: cy,
    scale: t.scale,
    baseW,
    baseH,
    crop: t.crop,
  };
}

export interface PreviewLayers {
  background?: ClipItem;
  overlays: ClipItem[];
  captions: ClipItem[];
}

export function getActivePreviewLayers(doc: ProjectDoc, time: number): PreviewLayers {
  const mainId = getMainTrackId(doc);
  let background: ClipItem | undefined;
  if (mainId && !doc.tracks[mainId]?.hidden) {
    background = itemsOnTrack(doc, mainId).filter((it) => it.start <= time + 0.0015 && time < endOf(it) - 1e-4).pop();
  }
  const overlays: ClipItem[] = [];
  const captions: ClipItem[] = [];
  for (const tid of doc.trackOrder) {
    const tr = doc.tracks[tid];
    if (!tr || tr.hidden || tid === mainId) continue;
    for (const it of itemsOnTrack(doc, tid)) {
      if (it.start <= time + 0.0015 && time < endOf(it) - 1e-4) {
        if (it.kind === 'caption') captions.push(it);
        else if (it.kind === 'video') overlays.push(it);
      }
    }
  }
  // 字幕统一按字幕轨放在最上层（即使混入非字幕轨也兜底）
  for (const it of doc.items) {
    if (it.kind === 'caption' && doc.tracks[it.track] && !doc.tracks[it.track]?.hidden) {
      if (it.track === mainId && it.start <= time + 0.0015 && time < endOf(it) - 1e-4) captions.push(it);
    }
  }
  captions.sort((a, b) => a.start - b.start);
  return { background, overlays, captions };
}

export function captionFontSizeCanvas(item: ClipItem): number {
  return Math.max(12, Math.round((item.fontSize ?? 28) * (item.scale ?? 1)));
}
