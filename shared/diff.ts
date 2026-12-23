import type { ProjectDoc } from './types';
import { timelineDuration, trackDisplayName } from './types';
import { applyActions } from './reducer';
import type { Action } from './actions';

export interface DiffSummary {
  addedIds: string[];
  removedIds: string[];
  changedIds: string[];
  lines: string[];
  durationBefore: number;
  durationAfter: number;
  isEmpty: boolean;
}

const describeItem = (doc: ProjectDoc, id: string) => {
  const it = doc.items.find((x) => x.id === id);
  return it ? `${it.name}（${it.start.toFixed(2)}s 起，长 ${it.duration.toFixed(2)}s，位于 ${trackDisplayName(doc, it.track)}）` : '';
};

export function computeDiff(before: ProjectDoc, actions: Action[]): { after: ProjectDoc; summary: DiffSummary } {
  const after = applyActions(before, actions);
  const oldMap = new Map(before.items.map((it) => [it.id, it]));
  const newMap = new Map(after.items.map((it) => [it.id, it]));
  const addedIds: string[] = [];
  const removedIds: string[] = [];
  const changedIds: string[] = [];
  const lines: string[] = [];

  for (const id of newMap.keys()) {
    if (!oldMap.has(id)) addedIds.push(id);
  }
  for (const [id] of oldMap) {
    if (!newMap.has(id)) removedIds.push(id);
  }
  for (const [id, oldIt] of oldMap) {
    const newIt = newMap.get(id);
    if (!newIt) continue;
    const diffs: string[] = [];
    if (oldIt.track !== newIt.track) diffs.push(`换到 ${trackDisplayName(after, newIt.track)}`);
    if (Math.abs(oldIt.start - newIt.start) > 1e-6) diffs.push(`位置 ${oldIt.start.toFixed(2)}s → ${newIt.start.toFixed(2)}s`);
    if (Math.abs(oldIt.duration - newIt.duration) > 1e-6 || Math.abs(oldIt.srcIn - newIt.srcIn) > 1e-6) {
      diffs.push(`时长 ${oldIt.duration.toFixed(2)}s → ${newIt.duration.toFixed(2)}s`);
    }
    if (oldIt.speed !== newIt.speed) diffs.push(newIt.speed === 0 ? '设为定格画面' : `倍速 ${oldIt.speed}x → ${newIt.speed}x`);
    if (oldIt.text !== newIt.text) diffs.push(`文字改为「${(newIt.text ?? '').slice(0, 20)}」`);
    if (!diffs.length && JSON.stringify(oldIt) !== JSON.stringify(newIt)) {
      diffs.push('更新画面位置 / 大小 / 裁剪 / 样式属性');
    }
    if (diffs.length) {
      changedIds.push(id);
      lines.push(`${newIt.name}：${diffs.join('、')}`);
    }
  }

  for (const id of addedIds.slice(0, 12)) lines.push(`新增：${describeItem(after, id)}`);
  for (const id of removedIds.slice(0, 12)) lines.push(`删除：${describeItem(before, id)}`);

  const tracksBefore = new Set(before.trackOrder);
  const tracksAfter = new Set(after.trackOrder);
  for (const id of tracksAfter) if (!tracksBefore.has(id)) lines.push(`新增轨道：${trackDisplayName(after, id)}`);
  for (const id of tracksBefore) if (!tracksAfter.has(id)) lines.push(`删除轨道：${trackDisplayName(before, id)}`);

  if (!lines.length && before !== after) {
    for (const id of after.trackOrder) {
      const a = before.tracks[id];
      const b = after.tracks[id];
      if (a && b && JSON.stringify(a) !== JSON.stringify(b)) lines.push(`更新轨道设置：${trackDisplayName(after, id)}`);
    }
  }

  const durationBefore = timelineDuration(before);
  const durationAfter = timelineDuration(after);
  const isEmpty =
    addedIds.length === 0 && removedIds.length === 0 && changedIds.length === 0 && lines.length === 0;

  return {
    after,
    summary: {
      addedIds,
      removedIds,
      changedIds,
      lines: lines.slice(0, 16),
      durationBefore,
      durationAfter,
      isEmpty,
    },
  };
}
