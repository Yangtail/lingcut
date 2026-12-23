import type { TrackId, TrackKind, TrackFlags, ClipItem, MediaAsset, TimelineMarker, TranscriptSegment } from './types';

export type Action =
  | { type: 'track.create'; id: string; kind: TrackKind; name?: string; order?: number }
  | { type: 'track.update'; trackId: TrackId; patch: Partial<Pick<TrackFlags, 'name' | 'hidden' | 'muted' | 'locked' | 'collapsed'>> }
  | { type: 'track.move'; trackId: TrackId; order: number }
  | { type: 'track.delete'; trackId: TrackId }
  | { type: 'clip.add'; item: Omit<ClipItem, 'id'> & { id?: string }; ripple?: boolean }
  | { type: 'clip.move'; id: string; trackId?: TrackId; start: number; ripple?: boolean }
  | { type: 'clip.trim'; id: string; start: number; duration: number; srcIn: number }
  | { type: 'clip.split'; id: string; at: number; newId?: string }
  | { type: 'clip.remove'; id: string; ripple?: boolean }
  | { type: 'clip.retime'; id: string; speed: number }
  | { type: 'clip.caption'; trackId: TrackId; start: number; duration: number; text: string; id?: string }
  | { type: 'clip.updateText'; id: string; text: string }
  | { type: 'clip.patch'; id: string; patch: Partial<Pick<ClipItem, 'textColor' | 'fontSize' | 'effect' | 'anim' | 'transitionIn' | 'assetId' | 'srcIn' | 'reversed' | 'speed' | 'name' | 'duration' | 'x' | 'y' | 'scale' | 'crop' | 'text'>> }
  | { type: 'clip.freeze'; id: string; at: number; duration?: number; freezeId?: string; leftId?: string }
  | { type: 'clip.stretch'; id: string; duration: number; speed: number; start?: number }
  | { type: 'clip.cutSourceRanges'; trackId: TrackId; ranges: Array<{ start: number; end: number }> }
  | { type: 'clip.restoreSourceRange'; trackId: TrackId; srcStart: number; srcEnd: number }
  | { type: 'transcript.set'; segments: TranscriptSegment[] }
  | { type: 'transcript.updateText'; id: string; text: string }
  | { type: 'marker.add'; marker: { id?: string; time: number; label: string; color?: string } }
  | { type: 'marker.update'; id: string; patch: Partial<Pick<TimelineMarker, 'time' | 'label' | 'color'>> }
  | { type: 'marker.remove'; id: string }
  | { type: 'track.closeGaps'; trackId: TrackId }
  | { type: 'assets.add'; assets: MediaAsset[] }
  | { type: 'assets.remove'; assetId: string };

export interface BatchAction {
  type: 'batch';
  actions: Action[];
}

export type AnyAction = Action | BatchAction;

const ACTION_TYPES = new Set<string>([
  'track.create', 'track.update', 'track.move', 'track.delete',
  'clip.add', 'clip.move', 'clip.trim', 'clip.split', 'clip.remove', 'clip.retime', 'clip.caption', 'clip.updateText', 'clip.patch',
  'track.closeGaps', 'clip.freeze', 'clip.stretch', 'marker.add', 'marker.update', 'marker.remove', 'assets.add', 'assets.remove', 'batch',
  'clip.cutSourceRanges', 'clip.restoreSourceRange', 'transcript.set', 'transcript.updateText',
]);

const isTrackKind = (v: unknown): v is TrackKind => v === 'video' || v === 'audio' || v === 'caption';

export function validateActions(raw: unknown): { ok: true; actions: Action[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: 'actions 必须是数组' };
  if (raw.length === 0) return { ok: true, actions: [] };
  if (raw.length > 60) return { ok: false, error: '单次计划最多 60 个操作' };
  const result: Action[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || typeof (item as { type?: unknown }).type !== 'string') {
      return { ok: false, error: '存在非法的 action 对象' };
    }
    const a = item as Record<string, unknown> & { type: string };
    if (!ACTION_TYPES.has(a.type) || a.type === 'batch') return { ok: false, error: `不支持的操作类型: ${a.type}` };
    if ('trackId' in a && typeof a.trackId !== 'string') return { ok: false, error: 'trackId 必须是字符串' };
    if ('id' in a && a.id !== undefined && typeof a.id !== 'string') return { ok: false, error: 'id 必须是字符串' };
    for (const key of ['start', 'duration', 'srcIn', 'at', 'speed', 'order', 'time', 'x', 'y', 'scale']) {
      if (key in a && a[key] !== undefined && (typeof a[key] !== 'number' || !Number.isFinite(a[key]))) {
        return { ok: false, error: `${key} 必须是有效数字` };
      }
    }
    if (a.type === 'track.create' && !isTrackKind(a.kind)) return { ok: false, error: 'track.create 需要合法 kind' };
    if ((a.type === 'clip.caption' || a.type === 'clip.updateText') && (typeof a.text !== 'string' || a.text.length > 500)) {
      return { ok: false, error: '字幕文本无效或超长' };
    }
    if (a.type === 'clip.patch') {
      if (!a.patch || typeof a.patch !== 'object' || Array.isArray(a.patch)) {
        return { ok: false, error: 'clip.patch 的 patch 必须是对象' };
      }
      const allowed = ['textColor', 'fontSize', 'effect', 'anim', 'transitionIn', 'assetId', 'srcIn', 'reversed', 'speed', 'name', 'duration', 'x', 'y', 'scale', 'crop', 'text'];
      const clean: Record<string, unknown> = {};
      for (const k of Object.keys(a.patch as Record<string, unknown>)) {
        if (!allowed.includes(k)) return { ok: false, error: `clip.patch 不支持字段 ${k}` };
        clean[k] = (a.patch as Record<string, unknown>)[k];
      }
      result.push({ type: 'clip.patch', id: String(a.id), patch: clean as Extract<Action, { type: 'clip.patch' }>['patch'] });
      continue;
    }
    if (a.type === 'marker.add') {
      const m = a.marker as { time?: unknown; label?: unknown } | undefined;
      if (!m || typeof m.time !== 'number' || !Number.isFinite(m.time) || m.time < 0 || typeof m.label !== 'string' || m.label.length > 100) {
        return { ok: false, error: 'marker.add 参数不合法（需要 time >= 0 与不超过100字的 label）' };
      }
      continue;
    }
    if (a.type === 'marker.update' && (!a.patch || typeof a.patch !== 'object')) {
      return { ok: false, error: 'marker.update 缺少 patch 对象' };
    }
    if (a.type === 'transcript.set' && (!Array.isArray(a.segments) || a.segments.length > 8000)) {
      return { ok: false, error: 'transcript.set 参数不合法' };
    }
    if (a.type === 'transcript.updateText' && typeof a.text !== 'string') {
      return { ok: false, error: 'transcript.updateText 需要 text 字符串' };
    }
    if (a.type === 'clip.cutSourceRanges' && (!Array.isArray(a.ranges) || a.ranges.length > 1000)) {
      return { ok: false, error: 'clip.cutSourceRanges 需要 ranges 数组' };
    }
    result.push(item as Action);
  }
  return { ok: true, actions: result };
}
