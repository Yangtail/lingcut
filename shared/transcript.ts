import type { ClipItem, CutSuggestion, ProjectDoc, TrackId, TranscriptSegment } from './types';
import { endOf, getMainTrackId, itemsOnTrack, roundTime, uid } from './types';

export const DEFAULT_FILLERS = ['呃', '嗯', '那个', '就是', '然后', '额'];

const PUNCT_RE = /[\s，。！？、；：,.!?;:"“”‘’（）()【】\[\]~～—…-]/g;
const PUNCT_TEST = /[\s，。！？、；：,.!?;:"“”‘’（）()【】\[\]~～—…-]/;

const cleanText = (s: string): string => s.replace(PUNCT_RE, '');

/** 用真实音频静音边界吸附 ASR 句段的粗略起止点，让剪辑切口落在实际开口/闭口处 */
export function snapSegmentsToSilences(
  segments: TranscriptSegment[],
  silences: Array<{ start: number; end: number }>,
): TranscriptSegment[] {
  const sil = silences.filter((s) => s.end - s.start >= 0.18).sort((a, b) => a.start - b.start);
  return segments.map((seg, i) => {
    let { start, end } = seg;
    const sCand = sil
      .filter((x) => x.end <= seg.start + 1.2 && x.end >= seg.start - 2.0)
      .sort((a, b) => Math.abs(a.end - seg.start) - Math.abs(b.end - seg.start))[0];
    if (sCand) start = Math.max(0, sCand.end - 0.03);
    const nextStart = segments[i + 1]?.start ?? Infinity;
    const eCand = sil
      .filter((x) => x.start >= seg.end - 1.8 && x.start <= seg.end + 1.6 && x.start < nextStart - 0.05)
      .sort((a, b) => Math.abs(a.start - seg.end) - Math.abs(b.start - seg.end))[0];
    if (eCand) end = eCand.start + 0.05;
    if (end - start < 0.2) return seg;
    return { ...seg, start: roundTime(start), end: roundTime(end) };
  });
}

export function mergeRanges(
  ranges: Array<{ start: number; end: number }>,
  gapTol = 0.06,
  minLen = 0.1,
): Array<{ start: number; end: number }> {
  const sorted = ranges
    .map((r) => ({ start: Math.max(0, roundTime(r.start)), end: Math.max(0, roundTime(r.end)) }))
    .filter((r) => r.end - r.start >= 0.03)
    .sort((a, b) => a.start - b.start);
  const out: Array<{ start: number; end: number }> = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + gapTol) {
      last.end = roundTime(Math.max(last.end, r.end));
    } else {
      out.push({ ...r });
    }
  }
  return out.filter((r) => r.end - r.start >= minLen - 1e-6);
}

function normalTrackItems(doc: ProjectDoc, trackId: TrackId): ClipItem[] {
  return itemsOnTrack(doc, trackId).filter((it) => it.kind !== 'caption' && it.speed > 0 && !it.freeze);
}

/** 把源素材区间映射到当前时间轴上的若干段区间 */
export function mapSourceToTimeline(doc: ProjectDoc, trackId: TrackId, srcStart: number, srcEnd: number): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (const it of normalTrackItems(doc, trackId)) {
    const sIn = it.srcIn;
    const sOut = roundTime(it.srcIn + it.duration * it.speed);
    const a = Math.max(srcStart, sIn);
    const b = Math.min(srcEnd, sOut);
    if (b - a <= 1e-4) continue;
    out.push({
      start: roundTime(it.start + (a - sIn) / it.speed),
      end: roundTime(it.start + (b - sIn) / it.speed),
    });
  }
  return out.sort((x, y) => x.start - y.start);
}

export function timelineToSource(doc: ProjectDoc, trackId: TrackId, time: number): number | null {
  for (const it of normalTrackItems(doc, trackId)) {
    if (time >= it.start - 1e-6 && time < endOf(it) - 1e-6) {
      return roundTime(it.srcIn + (time - it.start) * it.speed);
    }
  }
  return null;
}

export function sourceCoverage(doc: ProjectDoc, trackId: TrackId, srcStart: number, srcEnd: number): number {
  const total = Math.max(1e-6, srcEnd - srcStart);
  const covered = mapSourceToTimeline(doc, trackId, srcStart, srcEnd)
    .reduce((sum, r) => sum + (r.end - r.start), 0);
  return Math.min(1, covered / total);
}

/** 找出源区间里目前还没有被时间轴保留的子区间（用于“已删恢复”） */
export function uncoveredSourceRanges(doc: ProjectDoc, trackId: TrackId, srcStart: number, srcEnd: number): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  let cursor = srcStart;
  for (const it of normalTrackItems(doc, trackId)) {
    const sIn = it.srcIn;
    const sOut = it.srcIn + it.duration * it.speed;
    if (sOut <= cursor + 1e-6 || sIn >= srcEnd - 1e-6) continue;
    if (sIn > cursor + 0.04) out.push({ start: roundTime(cursor), end: roundTime(Math.min(sIn, srcEnd)) });
    cursor = Math.max(cursor, Math.min(sOut, srcEnd));
  }
  if (srcEnd - cursor > 0.04) out.push({ start: roundTime(cursor), end: roundTime(srcEnd) });
  return out.filter((r) => r.end - r.start >= 0.12);
}

/** 给定一组已勾选的源删减区间，计算合并后实际减少的时间轴时长 */
export function effectiveCutSeconds(ranges: Array<{ start: number; end: number }>, doc: ProjectDoc, trackId: TrackId): number {
  return roundTime(mergeRanges(ranges).reduce((sum, r) => {
    const len = r.end - r.start;
    const coveredRatio = sourceCoverage(doc, trackId, r.start, r.end);
    return sum + len * coveredRatio;
  }, 0));
}

function isFillerOnly(clauseClean: string, term: string): boolean {
  if (!clauseClean || clauseClean.length > 8) return false;
  if (clauseClean === term) return true;
  // 允许连续重复同一个口癖（如“那个那个”、“嗯嗯”），或单字语气词组合（“呃嗯”）
  let rest = clauseClean;
  while (rest.startsWith(term)) rest = rest.slice(term.length);
  if (rest.length === 0) return true;
  return clauseClean.length <= 4 && /^[呃嗯额啊噢哦]+$/.test(clauseClean);
}

export function findFillerSuggestions(transcript: TranscriptSegment[], fillers: string[]): CutSuggestion[] {
  const terms = Array.from(new Set(fillers.map((s) => s.trim()).filter(Boolean))).sort((a, b) => b.length - a.length);
  const out: CutSuggestion[] = [];

  for (const seg of transcript) {
    const cleanChars: Array<{ ch: string; idx: number }> = [];
    for (let i = 0; i < seg.text.length; i++) {
      const ch = seg.text[i];
      if (!PUNCT_TEST.test(ch)) cleanChars.push({ ch, idx: i });
    }
    if (!cleanChars.length) continue;
    const cleanStr = cleanChars.map((c) => c.ch).join('');
    const totalChars = cleanChars.length;
    const span = seg.end - seg.start;
    const timeAtCleanPos = (pos: number) => seg.start + (Math.max(0, Math.min(totalChars, pos)) / totalChars) * span;
    const origToCleanPos = new Map<number, number>();
    cleanChars.forEach((c, ci) => origToCleanPos.set(c.idx, ci));

    const segClean = cleanText(seg.text);
    const occupied: Array<[number, number]> = [];

    for (const term of terms) {
      let from = 0;
      while (from <= cleanStr.length - term.length) {
        const hit = cleanStr.indexOf(term, from);
        if (hit < 0) break;
        const endHit = hit + term.length;
        from = endHit;
        if (occupied.some(([a, b]) => hit < b && endHit > a)) continue;

        const origStart = cleanChars[hit].idx;
        const origEnd = cleanChars[endHit - 1].idx + 1;
        let clauseS = 0;
        let clauseE = seg.text.length;
        for (let k = origStart - 1; k >= 0; k--) {
          if (/[，。！？、；,.!?;\s\n]/.test(seg.text[k])) { clauseS = k + 1; break; }
        }
        for (let k = origEnd; k < seg.text.length; k++) {
          if (/[，。！？、；,.!?;\s\n]/.test(seg.text[k])) { clauseE = k; break; }
        }
        const clauseClean = cleanText(seg.text.slice(clauseS, clauseE));
        const standalone = isFillerOnly(clauseClean, term);

        let s: number;
        let e: number;
        if (clauseClean === segClean && segClean === term) {
          s = seg.start;
          e = seg.end;
        } else {
          const before = cleanChars.filter((c) => c.idx < origStart).length;
          const after = cleanChars.filter((c) => c.idx >= origEnd).length;
          s = timeAtCleanPos(before);
          e = timeAtCleanPos(totalChars - after);
          if (standalone) {
            const csClean = cleanChars.filter((c) => c.idx < clauseS).length;
            const ceClean = cleanChars.filter((c) => c.idx <= clauseE).length;
            s = Math.max(timeAtCleanPos(csClean), s - 0.06);
            e = Math.min(timeAtCleanPos(Math.max(csClean, ceClean)), e + 0.06);
          } else {
            e = Math.min(e, s + 1.2);
          }
        }
        s = roundTime(Math.max(seg.start, s));
        e = roundTime(Math.min(seg.end, e));
        if (e - s < 0.06) continue;

        occupied.push([hit, endHit]);
        const ctxStart = Math.max(0, origStart - 8);
        const ctxEnd = Math.min(seg.text.length, origEnd + 8);
        const context = `…${seg.text.slice(ctxStart, origStart)}【${seg.text.slice(origStart, origEnd)}】${seg.text.slice(origEnd, ctxEnd)}…`;
        out.push({
          id: uid('sg'),
          kind: 'filler',
          label: standalone ? `「${term}」` : `句中「${term}」`,
          detail: standalone ? context : `${context}（可能是正常用词，请确认）`,
          srcStart: s,
          srcEnd: e,
          approx: !(clauseClean === segClean && segClean === term),
          selected: clauseClean === segClean && segClean === term,
        });
      }
    }
  }
  return out.sort((a, b) => a.srcStart - b.srcStart);
}

function bigramDice(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const map = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    map.set(g, (map.get(g) ?? 0) + 1);
  }
  let hit = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2);
    const c = map.get(g) ?? 0;
    if (c > 0) { hit++; map.set(g, c - 1); }
  }
  return (2 * hit) / ((a.length - 1) + (b.length - 1));
}

export function findRepeatSuggestions(transcript: TranscriptSegment[]): CutSuggestion[] {
  const out: CutSuggestion[] = [];
  const loserSet = new Set<string>();
  const norm = transcript.map((t) => cleanText(t.text.replace(/呃|嗯|额|那个/g, '')));

  for (let i = 0; i < transcript.length; i++) {
    if (loserSet.has(transcript[i].id)) continue;
    for (let j = i + 1; j < Math.min(transcript.length, i + 5); j++) {
      if (loserSet.has(transcript[j].id)) continue;
      const a = norm[i];
      const b = norm[j];
      if (a.length < 6 || b.length < 6) continue;
      const sim = bigramDice(a, b);
      if (sim < 0.72) continue;
      const keepB = b.length >= a.length;
      const loserIdx = keepB ? i : j;
      loserIdx === i ? loserSet.add(transcript[i].id) : loserSet.add(transcript[j].id);
      const loser = transcript[loserIdx];
      const keeper = transcript[keepB ? j : i];
      out.push({
        id: uid('sg'),
        kind: 'repeat',
        label: '疑似重复句',
        detail: `与「${keeper.text.slice(0, 24)}」相似度 ${Math.round(sim * 100)}%，已保留更完整的一版`,
        srcStart: loser.start,
        srcEnd: loser.end,
        selected: true,
      });
      if (loserIdx === i) break;
    }
  }
  return out.sort((a, b) => a.srcStart - b.srcStart);
}

export function buildSilenceSuggestions(silences: Array<{ start: number; end: number }>, minDuration: number): CutSuggestion[] {
  const merged = mergeRanges(silences.filter((s) => s.end - s.start >= minDuration), 0.15, 0.2);
  return merged.map((r) => {
    const pad = Math.min(0.16, (r.end - r.start) * 0.15);
    const s = roundTime(r.start + pad / 2);
    const e = roundTime(r.end - pad / 2);
    return {
      id: uid('sg'),
      kind: 'silence' as const,
      label: `停顿 ${(r.end - r.start).toFixed(1)}s`,
      detail: '自动保留 0.16s 间隔',
      srcStart: s,
      srcEnd: Math.max(s + 0.12, e),
      selected: true,
    };
  }).filter((s) => s.srcEnd - s.srcStart >= 0.12);
}

export function transcriptToSrt(doc: ProjectDoc, transcript: TranscriptSegment[]): string {
  const trackId = getMainTrackId(doc);
  if (!trackId) return '';
  const entries: Array<{ start: number; end: number; text: string }> = [];
  for (const seg of [...transcript].sort((a, b) => a.start - b.start)) {
    const mapped = mapSourceToTimeline(doc, trackId, seg.start, seg.end);
    if (!mapped.length) continue;
    const start = mapped[0].start;
    const end = roundTime(mapped[mapped.length - 1].end);
    if (end - start < 0.12) continue;
    entries.push({ start, end, text: seg.text.trim() });
  }
  entries.sort((a, b) => a.start - b.start);
  const fmt = (sec: number) => {
    const ms = Math.max(0, Math.round(sec * 1000));
    const hh = Math.floor(ms / 3600000);
    const mm = Math.floor((ms % 3600000) / 60000);
    const ss = Math.floor((ms % 60000) / 1000);
    const rem = ms % 1000;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(rem).padStart(3, '0')}`;
  };
  return entries.map((e, i) => `${i + 1}\n${fmt(e.start)} --> ${fmt(Math.max(e.start + 0.1, e.end))}\n${e.text}\n`).join('\n');
}

const parseSrtTime = (raw: string): number | null => {
  const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?[,.](\d{1,3})/.exec(raw.trim());
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const sec = m[3] !== undefined ? Number(m[3]) : 0;
  const hh = m[3] !== undefined ? a : 0;
  const mm = m[3] !== undefined ? b : a;
  const ms = Number(m[4].padEnd(3, '0').slice(0, 3));
  return roundTime(hh * 3600 + mm * 60 + sec + ms / 1000);
};

export function parseSrt(raw: string): TranscriptSegment[] {
  const text = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!text) return [];
  const blocks = text.split(/\n\s*\n/);
  const out: TranscriptSegment[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx < 0) continue;
    const [l, r] = lines[arrowIdx].split('-->');
    const start = parseSrtTime(l);
    const end = parseSrtTime(r);
    const body = lines.slice(arrowIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (start !== null && end !== null && end > start && body) {
      out.push({ id: uid('seg'), text: body, start, end: roundTime(end) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** 把当前保留的文稿铺到字幕轨（替换原字幕轨片段），方便导出带字幕参考的粗剪或继续精剪 */
export function buildCaptionTrackActions(doc: ProjectDoc, transcript: TranscriptSegment[]): import('./actions').Action[] {
  const trackId = getMainTrackId(doc);
  if (!trackId) return [];
  let capTrack = doc.trackOrder.find((id) => doc.tracks[id]?.kind === 'caption');
  const actions: import('./actions').Action[] = [];
  if (!capTrack) {
    capTrack = uid('track');
    actions.push({ type: 'track.create', id: capTrack, kind: 'caption', name: '字幕轨' });
  }
  for (const it of itemsOnTrack(doc, capTrack)) {
    actions.push({ type: 'clip.remove', id: it.id, ripple: false });
  }
  for (const seg of [...transcript].sort((a, b) => a.start - b.start)) {
    const mapped = mapSourceToTimeline(doc, trackId, seg.start, seg.end);
    if (!mapped.length) continue;
    const start = mapped[0].start;
    const end = roundTime(mapped[mapped.length - 1].end);
    if (end - start < 0.2) continue;
    actions.push({ type: 'clip.caption', id: seg.id, trackId: capTrack, start, duration: roundTime(end - start), text: seg.text });
  }
  return actions;
}
