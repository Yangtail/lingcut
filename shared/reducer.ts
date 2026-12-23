import type { ClipItem, ProjectDoc, TrackId, TrackKind } from './types';
import { endOf, itemsOnTrack, roundTime, uid } from './types';
import type { Action, AnyAction } from './actions';
import { mergeRanges } from './transcript';

export function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd - 1e-6 && bStart < aEnd - 1e-6;
}

export function placeTrack(doc: ProjectDoc, id: string, kind: TrackKind, order?: number): TrackId[] {
  const rest = doc.trackOrder.filter((t) => t !== id);
  if (order !== undefined) {
    const idx = Math.max(0, Math.min(rest.length, Math.round(order)));
    rest.splice(idx, 0, id);
    return rest;
  }
  if (kind === 'caption') return [id, ...rest];
  const isAudioPos = kind === 'audio';
  if (isAudioPos) {
    const lastAudio = rest.map((t, i) => (doc.tracks[t]?.kind === 'audio' ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    if (lastAudio >= 0) {
      rest.splice(lastAudio + 1, 0, id);
      return rest;
    }
    return [...rest, id];
  }
  const videoIndices = rest.map((t, i) => (doc.tracks[t]?.kind === 'video' ? i : -1)).filter((i) => i >= 0);
  if (videoIndices.length === 0) {
    const firstAudio = rest.findIndex((t) => doc.tracks[t]?.kind === 'audio');
    const insertAt = firstAudio === -1 ? rest.length : firstAudio;
    rest.splice(insertAt, 0, id);
    return rest;
  }
  const insertAt = videoIndices[videoIndices.length - 1];
  rest.splice(insertAt, 0, id);
  return rest;
}

function sameKindTracks(doc: ProjectDoc, trackId: TrackId, kind: TrackKind): boolean {
  return Boolean(doc.tracks[trackId] && doc.tracks[trackId].kind === kind);
}

function isLocked(doc: ProjectDoc, trackId: TrackId): boolean {
  return Boolean(doc.tracks[trackId]?.locked);
}

function resolveInsert(others: ClipItem[], start: number, duration: number, ripple: boolean): { start: number; moved: Map<string, number> } {
  const sorted = [...others].sort((a, b) => a.start - b.start);
  const moved = new Map<string, number>();
  if (ripple) {
    let cursor = roundTime(start + duration);
    for (const other of sorted) {
      if (other.start < cursor - 1e-6 && endOf(other) > start + 1e-6) {
        moved.set(other.id, roundTime(cursor));
        cursor = roundTime(cursor + other.duration);
      }
    }
    return { start: roundTime(start), moved };
  }
  const desired = Math.max(0, roundTime(start));
  const candidates = new Set<number>([desired]);
  for (const o of sorted) {
    candidates.add(Math.max(0, roundTime(o.start - duration)));
    candidates.add(roundTime(endOf(o)));
  }
  const ordered = Array.from(candidates).sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired));
  const best = ordered.find((s) => !sorted.some((o) => overlaps(s, s + duration, o.start, endOf(o))));
  return { start: best ?? desired, moved };
}

function updateItem(doc: ProjectDoc, id: string, updater: (item: ClipItem) => ClipItem): ProjectDoc {
  let changed = false;
  const items = doc.items.map((it) => {
    if (it.id !== id) return it;
    const next = updater(it);
    if (next !== it) changed = true;
    return next;
  });
  return changed ? { ...doc, items } : doc;
}

function applySingle(doc: ProjectDoc, a: Action): ProjectDoc {
  switch (a.type) {
    case 'track.create': {
      if (!a.id || doc.tracks[a.id]) return doc;
      const tracks = { ...doc.tracks, [a.id]: { kind: a.kind, name: a.name } };
      const trackOrder = placeTrack({ ...doc, tracks }, a.id, a.kind, a.order);
      return { ...doc, tracks, trackOrder };
    }
    case 'track.update': {
      const t = doc.tracks[a.trackId];
      if (!t) return doc;
      return { ...doc, tracks: { ...doc.tracks, [a.trackId]: { ...t, ...a.patch } } };
    }
    case 'track.move': {
      if (!doc.tracks[a.trackId]) return doc;
      const rest = doc.trackOrder.filter((id) => id !== a.trackId);
      const idx = Math.max(0, Math.min(rest.length, Math.round(a.order)));
      rest.splice(idx, 0, a.trackId);
      return { ...doc, trackOrder: rest };
    }
    case 'track.delete': {
      if (!doc.tracks[a.trackId]) return doc;
      const tracks = { ...doc.tracks };
      delete tracks[a.trackId];
      return {
        ...doc,
        tracks,
        trackOrder: doc.trackOrder.filter((id) => id !== a.trackId),
        items: doc.items.filter((it) => it.track !== a.trackId),
      };
    }
    case 'assets.add': {
      const known = new Set(doc.assets.map((x) => x.path));
      const fresh = a.assets.filter((x) => !known.has(x.path));
      if (!fresh.length) return doc;
      return { ...doc, assets: [...doc.assets, ...fresh] };
    }
    case 'assets.remove': {
      if (doc.items.some((it) => it.assetId === a.assetId)) return doc;
      return { ...doc, assets: doc.assets.filter((x) => x.id !== a.assetId) };
    }
    case 'clip.caption': {
      if (!sameKindTracks(doc, a.trackId, 'caption') || isLocked(doc, a.trackId)) return doc;
      if (!Number.isFinite(a.start) || !Number.isFinite(a.duration) || a.duration < 0.2) return doc;
      const text = a.text.trim().slice(0, 500) || '新字幕';
      const others = doc.items.filter((it) => it.track === a.trackId);
      const fit = resolveInsert(others, Math.max(0, a.start), a.duration, false);
      const item: ClipItem = {
        id: a.id && !doc.items.some((x) => x.id === a.id) ? a.id : uid('cap'),
        track: a.trackId,
        kind: 'caption',
        name: text.slice(0, 24),
        text,
        start: fit.start,
        duration: roundTime(a.duration),
        srcIn: 0,
        speed: 1,
      };
      const nextDoc: ProjectDoc = { ...doc, items: [...doc.items, item] };
      const movedItems = nextDoc.items.map((it) => {
        const ns = fit.moved.get(it.id);
        return ns !== undefined ? { ...it, start: ns } : it;
      });
      return { ...nextDoc, items: movedItems };
    }
    case 'clip.patch': {
      const target = doc.items.find((it) => it.id === a.id);
      if (!target || isLocked(doc, target.track) || !a.patch) return doc;
      return updateItem(doc, target.id, (it) => ({ ...it, ...a.patch }));
    }
    case 'clip.updateText': {
      const target = doc.items.find((it) => it.id === a.id);
      if (!target || target.kind !== 'caption' || isLocked(doc, target.track)) return doc;
      const text = a.text.trim().slice(0, 500);
      if (!text || text === target.text) return doc;
      const items = doc.items.map((it) => (it.id === a.id ? { ...it, text, name: text.slice(0, 24) } : it));
      const transcript = doc.transcript?.map((seg) => (seg.id === a.id ? { ...seg, text } : seg));
      return { ...doc, items, ...(transcript ? { transcript } : {}) };
    }
    case 'clip.add': {
      const raw = a.item;
      if (!sameKindTracks(doc, raw.track, raw.kind) || isLocked(doc, raw.track)) return doc;
      if (raw.kind === 'caption' && raw.assetId) return doc;
      if (!Number.isFinite(raw.start) || !Number.isFinite(raw.duration) || raw.duration < 0.05) return doc;
      const speed = raw.speed > 0 ? raw.speed : 1;
      let duration = raw.duration;
      let srcIn = Math.max(0, raw.srcIn || 0);
      const asset = raw.assetId ? doc.assets.find((x) => x.id === raw.assetId) : undefined;
      if (raw.kind !== 'caption' && asset?.kind !== 'image') {
        if (!asset) return doc;
        const maxDur = Math.max(0.05, (asset.duration - srcIn) / speed);
        duration = Math.min(duration, maxDur);
        if (duration * speed > asset.duration - srcIn) srcIn = Math.max(0, asset.duration - duration * speed);
      }
      const others = doc.items.filter((it) => it.track === raw.track);
      const fit = resolveInsert(others, Math.max(0, raw.start), duration, Boolean(a.ripple));
      const item: ClipItem = {
        ...raw,
        id: raw.id && !doc.items.some((x) => x.id === raw.id) ? raw.id : uid('clip'),
        start: fit.start,
        duration: roundTime(duration),
        srcIn: roundTime(srcIn),
        speed,
      };
      return {
        ...doc,
        items: [
          ...doc.items.map((it) => {
            const ns = fit.moved.get(it.id);
            return ns !== undefined ? { ...it, start: ns } : it;
          }),
          item,
        ],
      };
    }
    case 'clip.move': {
      const target = doc.items.find((it) => it.id === a.id);
      if (!target) return doc;
      const toTrack = a.trackId && sameKindTracks(doc, a.trackId, target.kind) ? a.trackId : target.track;
      if (isLocked(doc, target.track) || isLocked(doc, toTrack)) return doc;
      if (!Number.isFinite(a.start)) return doc;
      const others = doc.items.filter((it) => it.track === toTrack && it.id !== target.id);
      const start = Math.max(0, a.start);
      const fit = resolveInsert(others, start, target.duration, Boolean(a.ripple));
      return {
        ...doc,
        items: doc.items.map((it) => {
          if (it.id === target.id) return { ...it, track: toTrack, start: fit.start };
          const ns = fit.moved.get(it.id);
          return ns !== undefined ? { ...it, start: ns } : it;
        }),
      };
    }
    case 'clip.trim': {
      const target = doc.items.find((it) => it.id === a.id);
      if (!target || isLocked(doc, target.track)) return doc;
      const asset = target.assetId ? doc.assets.find((x) => x.id === target.assetId) : undefined;
      let start = Math.max(0, roundTime(a.start));
      let srcIn = Math.max(0, roundTime(a.srcIn));
      const maxRightShift = endOf(target) - target.start - 0.1;
      if (start - target.start > maxRightShift) start = roundTime(target.start + maxRightShift);
      let duration = roundTime(a.duration);
      if (duration < 0.1) duration = 0.1;
      const isFreezeItem = target.speed === 0 || Boolean(target.freeze);
      const isStillImage = asset?.kind === 'image';
      if (isFreezeItem || isStillImage) {
        // 定格画面与贴纸图片：拉长时长不受源素材时长限制，定格源帧 srcIn 保持锁定
        srcIn = target.srcIn;
        duration = Math.min(duration, 3600);
      } else if (target.kind !== 'caption' && asset) {
        const maxSource = asset.duration - srcIn;
        if (maxSource <= 0.05) {
          srcIn = Math.max(0, roundTime(asset.duration - duration * target.speed));
        }
        const maxTimelineDur = Math.max(0.1, (asset.duration - srcIn) / target.speed);
        duration = Math.min(duration, roundTime(maxTimelineDur));
      }
      const others = doc.items.filter((it) => it.track === target.track && it.id !== target.id);
      const leftLimit = others.filter((o) => endOf(o) <= target.start + 1e-6).reduce((m, o) => Math.max(m, endOf(o)), 0);
      if (start < leftLimit) start = leftLimit;
      const origEnd = endOf(target);
      const rightLimit = others.filter((o) => o.start >= origEnd - 1e-6).reduce((m, o) => Math.min(m, o.start), Infinity);
      if (duration < 0.1) return doc;
      const desiredEnd = roundTime(start + duration);
      const shift = Number.isFinite(rightLimit) ? Math.max(0, roundTime(desiredEnd - rightLimit)) : 0;
      const items = doc.items.map((it) => {
        if (it.id === target.id) return { ...it, start, duration: roundTime(duration), srcIn };
        if (shift > 0 && it.track === target.track && it.start >= origEnd - 1e-6) return { ...it, start: roundTime(it.start + shift) };
        return it;
      });
      return { ...doc, items };
    }
    case 'clip.split': {
      const target = doc.items.find((it) => it.id === a.id);
      if (!target || isLocked(doc, target.track)) return doc;
      const at = roundTime(a.at);
      if (at <= target.start + 0.05 || at >= endOf(target) - 0.05) return doc;
      const leftDur = roundTime(at - target.start);
      const rightDur = roundTime(endOf(target) - at);
      const right: ClipItem = {
        ...target,
        id: a.newId && !doc.items.some((x) => x.id === a.newId) ? a.newId : uid('clip'),
        start: at,
        duration: rightDur,
        srcIn: roundTime(target.srcIn + leftDur * target.speed),
      };
      return {
        ...doc,
        items: doc.items.map((it) => (it.id === target.id ? { ...it, duration: leftDur } : it)).concat(right),
      };
    }
    case 'clip.remove': {
      const target = doc.items.find((it) => it.id === a.id);
      if (!target || isLocked(doc, target.track)) return doc;
      const remaining = doc.items.filter((it) => it.id !== target.id);
      if (!a.ripple) return { ...doc, items: remaining };
      const removedDur = target.duration;
      const removedEnd = endOf(target);
      return {
        ...doc,
        items: remaining.map((it) => {
          if (it.track === target.track && it.start >= removedEnd - 1e-6) {
            return { ...it, start: roundTime(Math.max(0, it.start - removedDur)) };
          }
          return it;
        }),
      };
    }
    case 'clip.retime': {
      const target = doc.items.find((it) => it.id === a.id);
      if (!target || target.speed === 0 || isLocked(doc, target.track) || target.kind === 'caption') return doc;
      if (!Number.isFinite(a.speed) || a.speed < 0.25 || a.speed > 4) return doc;
      const newDur = roundTime((target.duration * target.speed) / a.speed);
      return updateItem(doc, target.id, (it) => ({ ...it, speed: roundTime(a.speed), duration: newDur }));
    }
    case 'clip.freeze': {
      const target = doc.items.find((it) => it.id === a.id);
      if (!target || target.kind !== 'video' || target.speed === 0 || isLocked(doc, target.track)) return doc;
      const at = roundTime(a.at);
      if (at <= target.start + 0.05 || at >= endOf(target) - 0.05) return doc;
      const freezeDur = Math.max(0.2, roundTime(a.duration ?? 2));
      const leftDur = roundTime(at - target.start);
      const rightDur = roundTime(endOf(target) - at);
      const freezeSrcIn = roundTime(target.srcIn + leftDur * target.speed);
      const freezeId = a.freezeId && !doc.items.some((x) => x.id === a.freezeId) ? a.freezeId : uid('freeze');
      const leftId = a.leftId && !doc.items.some((x) => x.id === a.leftId) ? a.leftId : uid('clip');
      const leftItem: ClipItem = { ...target, id: leftId, duration: leftDur };
      const freezeItem: ClipItem = {
        ...target, id: freezeId, name: `${target.name} · 定格`, start: at, duration: freezeDur,
        srcIn: freezeSrcIn, speed: 0, freeze: true,
      };
      const rightItem: ClipItem = { ...target, start: roundTime(at + freezeDur), duration: rightDur };
      const items: ClipItem[] = [];
      for (const it of doc.items) {
        if (it.id === target.id) items.push(leftItem, freezeItem, rightItem);
        else if (it.track === target.track && it.start >= at - 1e-6) items.push({ ...it, start: roundTime(it.start + freezeDur) });
        else items.push(it);
      }
      return { ...doc, items };
    }
    case 'clip.stretch': {
      const target = doc.items.find((it) => it.id === a.id);
      if (!target || target.kind === 'caption' || isLocked(doc, target.track)) return doc;
      if (!Number.isFinite(a.speed) || !Number.isFinite(a.duration)) return doc;
      const speed = Math.round(Math.max(0.25, Math.min(4, a.speed)) * 100) / 100;
      let duration = Math.max(0.1, roundTime(a.duration));
      let start = a.start !== undefined ? Math.max(0, roundTime(a.start)) : target.start;
      const asset = target.assetId ? doc.assets.find((x) => x.id === target.assetId) : undefined;
      if (asset && asset.kind !== 'image') {
        const maxDur = (asset.duration - target.srcIn) / speed;
        duration = Math.min(duration, roundTime(Math.max(0.1, maxDur)));
      }
      const others = doc.items.filter((it) => it.track === target.track && it.id !== target.id);
      const leftLimit = others.filter((o) => endOf(o) <= target.start + 1e-6).reduce((m, o) => Math.max(m, endOf(o)), 0);
      const origEnd = endOf(target);
      const rightLimit = others.filter((o) => o.start >= origEnd - 1e-6).reduce((m, o) => Math.min(m, o.start), Infinity);
      if (start < leftLimit) start = leftLimit;
      if (duration < 0.1) return doc;
      const shift = Number.isFinite(rightLimit) ? Math.max(0, roundTime(start + duration - rightLimit)) : 0;
      const items = doc.items.map((it) => {
        if (it.id === target.id) return { ...it, start, duration: roundTime(duration), speed };
        if (shift > 0 && it.track === target.track && it.start >= origEnd - 1e-6) return { ...it, start: roundTime(it.start + shift) };
        return it;
      });
      return { ...doc, items };
    }
    case 'marker.add': {
      const m = a.marker;
      if (!m || !Number.isFinite(m.time) || m.time < 0) return doc;
      const id = m.id && !(doc.markers ?? []).some((x) => x.id === m.id) ? m.id : uid('m');
      const item = { id, time: roundTime(m.time), label: (m.label || '标记').trim().slice(0, 100) || '标记', color: m.color || '#bf5af2' };
      const markers = [...(doc.markers ?? []), item].sort((x, y) => x.time - y.time);
      return { ...doc, markers };
    }
    case 'marker.update': {
      const list = doc.markers ?? [];
      if (!list.some((m) => m.id === a.id)) return doc;
      const markers = list.map((m) => {
        if (m.id !== a.id) return m;
        const next = { ...m, ...a.patch };
        next.time = Math.max(0, roundTime(next.time));
        next.label = next.label.slice(0, 100);
        return next;
      }).sort((x, y) => x.time - y.time);
      return { ...doc, markers };
    }
    case 'marker.remove': {
      const list = doc.markers ?? [];
      if (!list.some((m) => m.id === a.id)) return doc;
      return { ...doc, markers: list.filter((m) => m.id !== a.id) };
    }
    case 'clip.cutSourceRanges': {
      if (!doc.tracks[a.trackId] || isLocked(doc, a.trackId)) return doc;
      const merged = mergeRanges(a.ranges ?? [], 0.06, 0.05);
      if (!merged.length) return doc;
      const trackItems = itemsOnTrack(doc, a.trackId);
      const removedTimelineCuts: Array<{ s: number; e: number }> = [];
      const replacements: ClipItem[] = [];
      for (const it of trackItems) {
        const origEnd = endOf(it);
        if (it.kind === 'caption' || it.speed === 0 || it.freeze) {
          replacements.push(it);
          continue;
        }
        const sIn = it.srcIn;
        const sOut = roundTime(it.srcIn + it.duration * it.speed);
        const cuts: Array<{ s: number; e: number }> = [];
        for (const r of merged) {
          const os = Math.max(sIn, r.start);
          const oe = Math.min(sOut, r.end);
          if (oe - os <= 0.01) continue;
          cuts.push({ s: roundTime(it.start + (os - sIn) / it.speed), e: roundTime(it.start + (oe - sIn) / it.speed) });
        }
        if (!cuts.length) {
          replacements.push(it);
          continue;
        }
        const mc = mergeRanges(cuts.map((c) => ({ start: c.s, end: c.e })), 0.02, 0.02)
          .map((c) => ({ s: c.start, e: c.end }))
          .filter((c) => c.e > it.start + 0.01 && c.s < origEnd - 0.01);
        for (const c of mc) removedTimelineCuts.push({ s: Math.max(it.start, c.s), e: Math.min(origEnd, c.e) });
        let cursor = it.start;
        let pieceIdx = 0;
        for (const c of mc) {
          if (c.s - cursor >= 0.05) {
            replacements.push({
              ...it,
              id: pieceIdx === 0 ? it.id : uid('clip'),
              start: roundTime(cursor),
              duration: roundTime(c.s - cursor),
              srcIn: roundTime(it.srcIn + (cursor - it.start) * it.speed),
            });
            pieceIdx++;
          }
          cursor = Math.max(cursor, c.e);
        }
        if (origEnd - cursor >= 0.05) {
          replacements.push({
            ...it,
            id: pieceIdx === 0 ? it.id : uid('clip'),
            start: roundTime(cursor),
            duration: roundTime(origEnd - cursor),
            srcIn: roundTime(it.srcIn + (cursor - it.start) * it.speed),
          });
        }
      }
      const tc = mergeRanges(removedTimelineCuts.map((c) => ({ start: c.s, end: c.e })), 0.02, 0.01);
      const shiftBefore = (t: number): number => {
        let sum = 0;
        for (const c of tc) {
          if (c.end <= t + 1e-3) sum += c.end - c.start;
        }
        return sum;
      };
      const positioned = replacements.map((it) => ({
        ...it,
        start: roundTime(Math.max(0, it.start - shiftBefore(it.start))),
      }));
      const replacedIds = new Set(trackItems.map((it) => it.id));
      const others: ClipItem[] = [];
      for (const it of doc.items) {
        if (replacedIds.has(it.id)) continue;
        if (it.kind === 'caption' && doc.tracks[it.track]?.kind === 'caption' && !isLocked(doc, it.track)) {
          const capEnd = endOf(it);
          let cutInside = 0;
          for (const c of tc) {
            const os = Math.max(it.start, c.start);
            const oe = Math.min(capEnd, c.end);
            if (oe > os) cutInside += oe - os;
          }
          const newDur = roundTime(it.duration - cutInside);
          if (newDur < 0.12) continue;
          let firstSurv = it.start;
          for (const c of tc) {
            if (c.end <= firstSurv + 1e-6) continue;
            if (c.start <= firstSurv + 1e-6) firstSurv = c.end;
            else break;
          }
          const shiftAtFirst = tc.reduce((sum, c) => (c.start < firstSurv - 1e-6 ? sum + (c.end - c.start) : sum), 0);
          others.push({
            ...it,
            start: roundTime(Math.max(0, firstSurv - shiftAtFirst)),
            duration: newDur,
          });
        } else {
          others.push(it);
        }
      }
      return { ...doc, items: [...others, ...positioned] };
    }
    case 'clip.restoreSourceRange': {
      if (!doc.tracks[a.trackId] || isLocked(doc, a.trackId)) return doc;
      const srcStart = Math.max(0, roundTime(a.srcStart));
      const srcEnd = roundTime(a.srcEnd);
      if (srcEnd - srcStart < 0.08) return doc;
      const trackItems = itemsOnTrack(doc, a.trackId).filter((it) => it.kind !== 'caption');
      if (!trackItems.length) return doc;
      const assetId = trackItems
        .slice()
        .sort((x, y) => Math.abs(x.srcIn - srcStart) - Math.abs(y.srcIn - srcStart))[0]?.assetId;
      const asset = assetId ? doc.assets.find((x) => x.id === assetId) : undefined;
      if (!asset) return doc;
      const endClamped = Math.min(srcEnd, asset.duration);
      const dur = roundTime(endClamped - srcStart);
      if (dur < 0.08) return doc;

      const srcDurOf = (it: ClipItem) => it.duration * (it.speed || 1);
      const preds = trackItems.filter((it) => it.srcIn + srcDurOf(it) <= srcStart + 0.25);
      const pred = preds.sort((x, y) => (y.srcIn + srcDurOf(y)) - (x.srcIn + x.duration * (x.speed || 1)))[0];
      let desired = pred ? endOf(pred) : 0;
      if (!pred) {
        const succ = trackItems.filter((it) => it.srcIn >= endClamped - 0.25).sort((x, y) => x.srcIn - y.srcIn)[0];
        desired = succ ? succ.start : trackItems.reduce((m, it) => Math.max(m, endOf(it)), 0);
      }
      const others = doc.items.filter((it) => it.track === a.trackId);
      const fit = resolveInsert(others, desired, dur, true);
      const item: ClipItem = {
        id: uid('clip'),
        track: a.trackId,
        kind: doc.tracks[a.trackId].kind,
        assetId: asset.id,
        name: asset.name,
        start: fit.start,
        duration: dur,
        srcIn: srcStart,
        speed: 1,
      };
      return {
        ...doc,
        items: [
          ...doc.items.map((it) => {
            const ns = fit.moved.get(it.id);
            return ns !== undefined ? { ...it, start: ns } : it;
          }),
          item,
        ],
      };
    }
    case 'transcript.set': {
      if (!Array.isArray(a.segments)) return doc;
      return { ...doc, transcript: a.segments.slice(0, 8000).sort((x, y) => x.start - y.start) };
    }
    case 'transcript.updateText': {
      const list = doc.transcript ?? [];
      const target = list.find((t) => t.id === a.id);
      const text = a.text.trim();
      if (!target || !text || text === target.text) return doc;
      const transcript = list.map((t) => (t.id === a.id ? { ...t, text } : t));
      const items = doc.items.map((it) =>
        it.id === a.id && it.kind === 'caption' && !isLocked(doc, it.track)
          ? { ...it, text, name: text.slice(0, 24) }
          : it,
      );
      return { ...doc, transcript, items };
    }
    case 'track.closeGaps': {
      if (!doc.tracks[a.trackId] || isLocked(doc, a.trackId)) return doc;
      const sorted = itemsOnTrack(doc, a.trackId);
      let cursor = sorted.length ? sorted[0].start : 0;
      const newStarts = new Map<string, number>();
      let changed = false;
      for (const it of sorted) {
        if (Math.abs(it.start - cursor) > 1e-6) changed = true;
        newStarts.set(it.id, roundTime(cursor));
        cursor = roundTime(cursor + it.duration);
      }
      if (!changed) return doc;
      return { ...doc, items: doc.items.map((it) => (newStarts.has(it.id) ? { ...it, start: newStarts.get(it.id)! } : it)) };
    }
    default:
      return doc;
  }
}

export function applyAction(doc: ProjectDoc, action: Action): ProjectDoc {
  return applySingle(doc, action);
}

export function applyActions(doc: ProjectDoc, actions: Action[]): ProjectDoc {
  let next = doc;
  for (const a of actions) {
    next = applySingle(next, a);
  }
  if (next !== doc) {
    return { ...next, revision: doc.revision + 1 };
  }
  return doc;
}

export function applyAnyAction(doc: ProjectDoc, action: AnyAction): ProjectDoc {
  if (action.type === 'batch') return applyActions(doc, action.actions);
  return applyActions(doc, [action]);
}

export function splitAtPlayhead(doc: ProjectDoc, clipIds: string[], at: number): Action[] {
  return clipIds
    .filter((id) => doc.items.some((it) => it.id === id && at > it.start && at < endOf(it)))
    .map((id) => ({ type: 'clip.split', id, at } as Action));
}
