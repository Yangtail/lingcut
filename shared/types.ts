export type TrackId = string;
export type TrackKind = 'video' | 'audio' | 'caption';

export interface MediaAsset {
  id: string;
  name: string;
  path: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  kind: 'video' | 'audio' | 'image';
  thumbUrl?: string;
}

export interface ClipItem {
  id: string;
  track: TrackId;
  kind: TrackKind;
  assetId?: string;
  name: string;
  start: number;
  duration: number;
  srcIn: number;
  speed: number;
  text?: string;
  color?: string;
  textColor?: string;
  fontSize?: number;
  effect?: string;
  anim?: string;
  transitionIn?: { type: string; duration: number };
  freeze?: boolean;
  reversed?: boolean;
  /** 元素原框中心点在工程画布上的坐标（画布像素）与缩放 */
  x?: number;
  y?: number;
  scale?: number;
  /** 画面四边裁切比例（0~0.45），预览与 FFmpeg crop 一致 */
  crop?: { l: number; t: number; r: number; b: number };
}

export interface TimelineMarker {
  id: string;
  time: number;
  label: string;
  color?: string;
}

/** 口播文稿句：start / end 为相对原始素材开头的源时间（秒），不随时间轴删减而漂移 */
export interface TranscriptSegment {
  id: string;
  text: string;
  start: number;
  end: number;
}

export type SuggestionKind = 'silence' | 'filler' | 'repeat' | 'ai';

/** 待审删减建议：勾选应用后才会真正切到时间轴 */
export interface CutSuggestion {
  id: string;
  kind: SuggestionKind;
  label: string;
  detail?: string;
  srcStart: number;
  srcEnd: number;
  approx?: boolean;
  selected: boolean;
}

export interface TrackFlags {
  kind: TrackKind;
  name?: string;
  hidden?: boolean;
  muted?: boolean;
  locked?: boolean;
  collapsed?: boolean;
}

export interface ProjectDoc {
  version: 1;
  revision: number;
  name: string;
  width: number;
  height: number;
  fps: number;
  assets: MediaAsset[];
  trackOrder: TrackId[];
  tracks: Record<TrackId, TrackFlags>;
  items: ClipItem[];
  markers?: TimelineMarker[];
  transcript?: TranscriptSegment[];
}

export const roundTime = (n: number): number => Math.round(n * 1000) / 1000;

export const uid = (prefix = 'id'): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `${prefix}_${c.randomUUID().slice(0, 8)}`;
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
};

export const endOf = (item: Pick<ClipItem, 'start' | 'duration'>): number =>
  roundTime(item.start + item.duration);

export function getMainTrackId(doc: ProjectDoc): TrackId | undefined {
  const videos = doc.trackOrder.filter((id) => doc.tracks[id]?.kind === 'video');
  return videos[videos.length - 1];
}

export function trackLabels(doc: ProjectDoc): Record<TrackId, string> {
  const labels: Record<TrackId, string> = {};
  const counters: Record<TrackKind, number> = { video: 0, audio: 0, caption: 0 };
  for (const id of [...doc.trackOrder].reverse()) {
    const kind = doc.tracks[id]?.kind;
    if (!kind) continue;
    counters[kind] += 1;
    labels[id] = kind === 'video' ? `V${counters[kind]}` : kind === 'audio' ? `A${counters[kind]}` : `T${counters[kind]}`;
  }
  return labels;
}

export function trackDisplayName(doc: ProjectDoc, id: TrackId): string {
  const t = doc.tracks[id];
  if (!t) return id;
  const label = trackLabels(doc)[id] ?? '';
  const isMain = getMainTrackId(doc) === id;
  const name = t.name || (isMain ? '主轨' : '');
  return name ? `${label} ${name}` : label;
}

export function itemsOnTrack(doc: ProjectDoc, trackId: TrackId): ClipItem[] {
  return doc.items
    .filter((it) => it.track === trackId)
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

export function timelineDuration(doc: ProjectDoc): number {
  let max = 0;
  for (const it of doc.items) {
    if (doc.tracks[it.track]?.hidden) continue;
    max = Math.max(max, endOf(it));
  }
  return roundTime(max);
}

export function formatTimecode(sec: number, fps = 30): string {
  const s = Math.max(0, sec);
  const totalFrames = Math.floor(s * fps + 1e-6);
  const ff = totalFrames % Math.round(fps);
  const whole = Math.floor(totalFrames / Math.round(fps));
  const hh = Math.floor(whole / 3600);
  const mm = Math.floor((whole % 3600) / 60);
  const ss = whole % 60;
  return [hh, mm, ss, ff].map((n) => String(n).padStart(2, '0')).join(':');
}

export type LibraryCategory = 'video' | 'audio' | 'sticker' | 'transition' | 'text' | 'animation' | 'effect';

export interface LibraryItem {
  id: string;
  name: string;
  category: LibraryCategory;
  kind: 'file' | 'preset';
  filePath?: string;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  assetKind: 'video' | 'audio' | 'image';
  thumbUrl?: string;
  preset?: Record<string, unknown>;
  builtin?: boolean;
  createdAt: string;
}

export interface DraftMeta {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface DraftSummary extends DraftMeta {
  duration: number;
  itemCount: number;
  coverUrl?: string;
}

export function createDefaultProject(): ProjectDoc {
  const tCap = uid('track');
  const tV2 = uid('track');
  const tV1 = uid('track');
  const tA1 = uid('track');
  return {
    version: 1,
    revision: 0,
    name: '未命名工程',
    width: 1280,
    height: 720,
    fps: 30,
    assets: [],
    trackOrder: [tCap, tV2, tV1, tA1],
    tracks: {
      [tCap]: { kind: 'caption', name: '字幕轨' },
      [tV2]: { kind: 'video', name: '叠加轨' },
      [tV1]: { kind: 'video', name: '主视频轨' },
      [tA1]: { kind: 'audio', name: '音频轨' },
    },
    items: [],
    markers: [],
  };
}
