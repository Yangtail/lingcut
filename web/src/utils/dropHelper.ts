import type { Action } from '../../../shared/actions';
import { libraryItemToActions, mediaAssetToActions, type UseLibraryOptions } from '../../../shared/libraryActions';
import { endOf, getMainTrackId, uid } from '../../../shared/types';
import { listLibrary } from '../api';
import { useStore } from '../store';
import type { AssetDragPayload } from './dnd';

export async function applyAssetDrop(
  payload: AssetDragPayload,
  target: { trackId?: string; time?: number; pos?: { x: number; y: number } },
): Promise<boolean> {
  const s = useStore.getState();
  const doc = s.doc();
  const opts: UseLibraryOptions = {
    target: 'timeline',
    start: target.time,
    trackId: target.trackId,
    pos: target.pos,
    playhead: target.pos ? s.playhead : undefined,
  };

  let actions: Action[] = [];

  if (payload.source === 'draft') {
    const asset = doc.assets.find((a) => a.id === payload.id);
    if (!asset) return false;
    actions = mediaAssetToActions(asset, doc, opts);
  } else {
    let item = s.libraryItems.find((x) => x.id === payload.id);
    if (!item) {
      try {
        const all = await listLibrary();
        s.setLibraryItems(all);
        item = all.find((x) => x.id === payload.id);
      } catch { /* 忽略拉取失败 */ }
    }
    if (!item) return false;

    if (item.kind === 'preset' && item.category !== 'text') {
      // 转场/动画/特效预设拖到轨道或预览：作用在落点时间对应的片段上
      const time = target.time ?? s.playhead;
      const candidates = doc.items.filter((it) => it.start <= time && time <= endOf(it) && (target.trackId ? it.track === target.trackId : it.track === getMainTrackId(doc)));
      const targets = candidates.length ? candidates : doc.items.filter((it) => s.selectedIds.includes(it.id));
      if (!targets.length) {
        s.showNotice('预设类素材要作用在片段上，请把素材拖到已有片段的位置');
        return false;
      }
      const presetActions = libraryItemToActions(item, doc, { target: 'selection', selectedIds: targets.map((t) => t.id) });
      s.setPlaying(false);
      s.commit(presetActions);
      s.setSelected(targets.map((t) => t.id));
      s.showNotice(`已把「${item.name}」应用到落点的 ${targets.length} 个片段`);
      return true;
    }
    actions = libraryItemToActions(item, doc, opts);
  }

  if (!actions.length) return false;
  const newIds: string[] = [];
  const normalized = actions.map((a) => {
    if (a.type === 'clip.add') {
      const id = a.item.id && !doc.items.some((x) => x.id === a.item.id) ? a.item.id : uid('drop');
      newIds.push(id);
      return { ...a, item: { ...a.item, id } };
    }
    if (a.type === 'clip.caption') {
      const id = a.id && !doc.items.some((x) => x.id === a.id) ? a.id : uid('drop');
      newIds.push(id);
      return { ...a, id };
    }
    return a;
  });

  s.setPlaying(false);
  s.commit(normalized);
  if (newIds.length) s.setSelected(newIds);
  s.showNotice(target.pos ? '已把素材放到预览画面落点处，可直接拖动位置或拉四角缩放' : '已把素材添加到时间轴落点位置');
  return true;
}
