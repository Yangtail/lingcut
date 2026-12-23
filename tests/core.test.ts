import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultProject, itemsOnTrack, getMainTrackId } from '../shared/types';
import type { MediaAsset, ProjectDoc } from '../shared/types';
import { applyActions } from '../shared/reducer';
import { validateActions } from '../shared/actions';
import { initHistory, commitActions, beginGesture, endGesture, undoHistory } from '../shared/history';
import { computeDiff } from '../shared/diff';
import { collectSnapPoints, resolveSnap } from '../shared/snap';
import type { Action } from '../shared/actions';
import { libraryItemToActions } from '../shared/libraryActions';
import type { LibraryItem } from '../shared/types';
import { createDraft, deleteDraft, readDraftWithAssets, saveDraft } from '../server/drafts';

const asset: MediaAsset = {
  id: 'a1', name: 'clip.mp4', path: 'C:\\fake\\clip.mp4', duration: 20, width: 1280, height: 720, fps: 30, hasAudio: true, kind: 'video',
};

function seededProject(): { doc: ProjectDoc; mainId: string } {
  const base = createDefaultProject();
  const mainId = getMainTrackId(base)!;
  const doc = applyActions(base, [
    { type: 'assets.add', assets: [asset] },
    { type: 'clip.add', item: { track: mainId, kind: 'video', assetId: 'a1', name: '第一段', start: 0, duration: 10, srcIn: 0, speed: 1 } },
    { type: 'clip.add', item: { track: mainId, kind: 'video', assetId: 'a1', name: '第二段', start: 10, duration: 6, srcIn: 10, speed: 1 } },
  ]);
  return { doc, mainId };
}

test('轨道增删、别名顺序与锁定保护', () => {
  const { doc, mainId } = seededProject();
  const created = applyActions(doc, [{ type: 'track.create', id: 'tExtra', kind: 'video', name: '画中画2' }]);
  assert.equal(created.trackOrder.includes('tExtra'), true);
  assert.equal(getMainTrackId(created), mainId, '新增叠加轨不应取代底部主轨');

  const locked = applyActions(created, [
    { type: 'track.update', trackId: mainId, patch: { locked: true } },
    { type: 'clip.remove', id: doc.items[0].id, ripple: true },
  ]);
  assert.equal(locked.items.length, doc.items.length, '锁定轨道上不能删除片段');

  const deleted = applyActions(created, [{ type: 'track.delete', trackId: 'tExtra' }]);
  assert.equal(deleted.tracks.tExtra, undefined);
});

test('修剪保持源时间映射（srcIn）与源素材边界', () => {
  const { doc, mainId } = seededProject();
  const first = doc.items[0];
  const next = applyActions(doc, [{ type: 'clip.trim', id: first.id, start: 2, duration: 8, srcIn: 2 }]);
  const t = next.items.find((i) => i.id === first.id)!;
  assert.equal(t.start, 2);
  assert.equal(t.srcIn, 2);
  assert.equal(t.duration, 8);
  assert.ok(t.start >= 0 && t.start + t.duration <= itemsOnTrack(next, mainId)[1].start + 1e-6);

  const overSource = applyActions(next, [{ type: 'clip.trim', id: first.id, start: 2, duration: 50, srcIn: 5 }]);
  const t2 = overSource.items.find((i) => i.id === first.id)!;
  assert.ok(t2.srcIn + t2.duration * t2.speed <= asset.duration + 1e-3, '不能超过源素材总长');
});

test('切分点 srcIn 正确继承倍速偏移', () => {
  const { doc } = seededProject();
  const id = doc.items[0].id;
  const split = applyActions(doc, [{ type: 'clip.split', id, at: 4 }]);
  const list = split.items.filter((i) => i.track === doc.items[0].track).sort((a, b) => a.start - b.start);
  assert.equal(list.length, 3);
  assert.equal(list[0].duration, 4);
  assert.equal(list[1].start, 4);
  assert.equal(list[1].srcIn, 4);
  assert.equal(list[1].duration, 6);
});

test('波纹删除（磁吸）闭合后方片段空隙，非波纹保留空隙', () => {
  const { doc, mainId } = seededProject();
  const target = doc.items[0];
  const ripple = applyActions(doc, [{ type: 'clip.remove', id: target.id, ripple: true }]);
  const listR = itemsOnTrack(ripple, mainId);
  assert.equal(listR.length, 1);
  assert.equal(listR[0].start, 0, '磁吸删除后第二段回到 0');

  const gap = applyActions(doc, [{ type: 'clip.remove', id: target.id, ripple: false }]);
  const listG = itemsOnTrack(gap, mainId);
  assert.equal(listG[0].start, 10, '非波纹删除保留原位置');
  const withGap = applyActions(doc, [{ type: 'clip.add', item: { track: mainId, kind: 'video', assetId: 'a1', name: '第三段', start: 22, duration: 4, srcIn: 2, speed: 1 } }]);
  const closed = applyActions(withGap, [{ type: 'track.closeGaps', trackId: mainId }]);
  const afterClose = itemsOnTrack(closed, mainId);
  assert.equal(afterClose[0].start, 0, '保留首片段起点，避免跨轨音画错位');
  assert.equal(afterClose[1].start, 10, '片间空隙被闭合，第三段贴到第一段末尾');
});

test('撤销历史：连续手势合并为 1 步，选择不计历史', () => {
  const { doc } = seededProject();
  let h = initHistory(doc);
  h = beginGesture(h);
  h = commitActions(h, [{ type: 'clip.move', id: doc.items[0].id, start: 1, ripple: false }]);
  h = commitActions(h, [{ type: 'clip.move', id: doc.items[0].id, start: 2.5, ripple: false }]);
  h = endGesture(h);
  assert.equal(h.past.length, 1, '拖动过程只产生 1 条撤销记录');
  h = undoHistory(h);
  assert.equal(h.present.items.find((i) => i.id === doc.items[0].id)!.start, 0);
});

test('Diff 在副本上计算且不修改原工程，revision 只加一次', () => {
  const { doc } = seededProject();
  const beforeRev = doc.revision;
  const { after, summary } = computeDiff(doc, [
    { type: 'clip.remove', id: doc.items[0].id, ripple: true },
    { type: 'clip.retime', id: doc.items[1].id, speed: 2 },
  ]);
  assert.equal(doc.revision, beforeRev);
  assert.equal(doc.items.length, 2);
  assert.equal(summary.removedIds.length, 1);
  assert.equal(summary.changedIds.length, 1);
  assert.equal(after.revision, beforeRev + 1, '一批多动作只递增一次版本号');
  assert.equal(summary.isEmpty, false);
});

test('AI 精确坐标移动时寻找最近合法空位且不产生轨道重叠', () => {
  const { doc, mainId } = seededProject();
  const first = doc.items[0];
  const moved = applyActions(doc, [{ type: 'clip.move', id: first.id, start: 30, ripple: false }]);
  const t = moved.items.find((i) => i.id === first.id)!;
  assert.equal(t.start, 30, '第30秒为空旷区域时精确落位');
  const near = applyActions(doc, [{ type: 'clip.move', id: first.id, start: 11, ripple: false }]);
  const nt = near.items.find((i) => i.id === first.id)!;
  const list = itemsOnTrack(near, mainId);
  for (let i = 1; i < list.length; i++) {
    assert.ok(list[i].start >= list[i - 1].start + list[i - 1].duration - 1e-6, '同轨片段首尾不重叠');
  }
  assert.ok(Number.isFinite(nt.start));
});

test('吸附迟滞（STICKY_RELEASE）防抖：吸住后 1.5 倍半径内保持吸附', () => {
  const { doc } = seededProject();
  const pts = collectSnapPoints(doc, 5, [doc.items[0].id]);
  const initial = resolveSnap(pts, [9.9], 0.3, null);
  assert.ok(initial.snapAt !== null, '9.9s 靠近 10s 片段起点应吸附');
  assert.ok(Math.abs(initial.snapAt! - 10) < 1e-6);
  assert.ok(initial.hold);

  const withinRelease = resolveSnap(pts, [10.35], 0.3, initial.hold);
  assert.equal(withinRelease.snapAt, 10, '距吸附点 0.35s 在 1.5 倍阈值(0.45s)内仍保持吸住');

  const released = resolveSnap(pts, [10.6], 0.3, initial.hold);
  assert.equal(released.snapAt, null, '超出 1.5 倍阈值后脱钩');
});

test('外部 AI Action 白名单与参数校验', () => {
  const good = validateActions([{ type: 'clip.remove', id: 'x', ripple: true }]);
  assert.equal(good.ok, true);
  const badType = validateActions([{ type: 'shell.exec', cmd: 'rm -rf' }]);
  assert.equal(badType.ok, false);
  const badNum = validateActions([{ type: 'clip.move', id: 'x', start: 'abc' }]);
  assert.equal(badNum.ok, false);
  const badBatch = validateActions([{ type: 'batch', actions: [] } as unknown as Action]);
  assert.equal(badBatch.ok, false);
});

test('clip.patch 更新预设属性、计入 Diff 且被 validateActions 白名单过滤', () => {
  const { doc } = seededProject();
  const id = doc.items[0].id;
  const v = validateActions([{ type: 'clip.patch', id, patch: { textColor: '#ffd60a', fontSize: 28, badKey: 'x' } }]);
  assert.equal(v.ok, false, '非法字段应被拒绝');

  const good = validateActions([{ type: 'clip.patch', id, patch: { effect: 'grayscale', fontSize: 26 } }]);
  assert.equal(good.ok, true);
  const { after, summary } = computeDiff(doc, good.ok ? good.actions : []);
  assert.equal(after.items.find((i) => i.id === id)!.effect, 'grayscale');
  assert.equal(summary.changedIds.includes(id), true, '仅改样式也必须计入 Diff');
});

test('素材库条目转换为 Action：转场应用到选中、文件音频落到音频轨', () => {
  const { doc, mainId } = seededProject();
  const mainItems = itemsOnTrack(doc, mainId);
  const transItem: LibraryItem = {
    id: 'lib_t1', name: '叠化', category: 'transition', kind: 'preset', duration: 0.5,
    width: 0, height: 0, hasAudio: false, assetKind: 'video', preset: { transitionType: 'dissolve', duration: 0.5 }, createdAt: '',
  };
  const selIds = [mainItems[1].id];
  const actions = libraryItemToActions(transItem, doc, { target: 'selection', selectedIds: selIds });
  const next = applyActions(doc, actions);
  assert.equal(next.items.find((i) => i.id === selIds[0])!.transitionIn?.type, 'dissolve');

  const audioLib: LibraryItem = {
    id: 'lib_a1', name: 'BGM.mp3', category: 'audio', kind: 'file', filePath: 'C:\fake\bgm.mp3',
    duration: 30, width: 0, height: 0, hasAudio: true, assetKind: 'audio', createdAt: '',
  };
  const aActs = libraryItemToActions(audioLib, next, { target: 'timeline', playhead: 2 });
  const afterAudio = applyActions(next, aActs);
  const audioTrackId = afterAudio.trackOrder.find((id) => afterAudio.tracks[id]?.kind === 'audio')!;
  const addedAudio = afterAudio.items.find((it) => it.track === audioTrackId)!;
  assert.equal(addedAudio.name, 'BGM.mp3');
  assert.equal(addedAudio.start, 2, '音频按传入播放头位置放置');
});

test('草稿落盘保存、改名、重读保持片段一致（原子写入）', async () => {
  const { doc } = seededProject();
  doc.name = '测试草稿';
  const created = createDraft('测试草稿');
  try {
    const meta = saveDraft(created.meta.id, doc);
    assert.ok(meta);
    const loaded = await readDraftWithAssets(created.meta.id);
    assert.ok(loaded);
    assert.equal(loaded!.doc.items.length, 2);
    assert.equal(loaded!.doc.items[0].start, 0);
    assert.equal(loaded!.missingPaths!.includes(asset.path), true, '假路径应被识别为丢失素材');
  } finally {
    assert.equal(deleteDraft(created.meta.id), true);
  }
});

test('定格插入：切三段、定格 speed=0、右段与后方顺延且不重叠，定格可自由拉伸时长', () => {
  const { doc, mainId } = seededProject();
  const mainBefore = itemsOnTrack(doc, mainId);
  const secondId = mainBefore[1].id;
  const secondStartBefore = mainBefore[1].start;

  const next = applyActions(doc, [{ type: 'clip.freeze', id: mainBefore[0].id, at: 4, duration: 2 }]);
  const list = itemsOnTrack(next, mainId);
  assert.equal(list.length, 4, '原两段 + 插入定格段后变 3+1 段（右段复用原id）');
  const freeze = list.find((it) => it.speed === 0)!;
  assert.ok(freeze && freeze.freeze);
  assert.equal(freeze.start, 4);
  assert.equal(freeze.duration, 2);
  assert.equal(freeze.srcIn, 4, '定格源帧锁定在源时间第 4 秒');

  const movedSecond = list.find((it) => it.id === secondId)!;
  assert.equal(movedSecond.start, secondStartBefore + 2, '后方片段顺延 2 秒');

  // 定格片段拉长时间到 6 秒不受源素材时长限制
  const stretched = applyActions(next, [{ type: 'clip.trim', id: freeze.id, start: 4, duration: 6, srcIn: 99 }]);
  const fz2 = stretched.items.find((it) => it.id === freeze.id)!;
  assert.equal(fz2.duration, 6, '定格时长可以拉长到 6 秒');
  assert.equal(fz2.srcIn, 4, '拉伸定格不改变锁定源帧 srcIn');
});

test('变速拉伸：时长与倍速保持源内容总量不变，范围限制 0.25~4', () => {
  const { doc } = seededProject();
  const first = doc.items[0]; // duration 10 speed 1 => srcTotal 10
  const slow = applyActions(doc, [{ type: 'clip.stretch', id: first.id, duration: 20, speed: 0.5 }]);
  const it1 = slow.items.find((i) => i.id === first.id)!;
  assert.equal(it1.duration, 20);
  assert.equal(it1.speed, 0.5);
  assert.equal(it1.duration * it1.speed, 10, '拉长2倍但倍速减半，源内容总量不变');

  const invalid = applyActions(slow, [{ type: 'clip.stretch', id: first.id, duration: 100, speed: 8 }]);
  const it2 = invalid.items.find((i) => i.id === first.id)!;
  assert.ok(it2.speed <= 4, '倍速被限制在 4 倍以内');
});

test('标记增改删与排序、白名单校验', () => {
  const { doc } = seededProject();
  let d = applyActions(doc, [
    { type: 'marker.add', marker: { id: 'm1', time: 8, label: '高潮点', color: '#ff9f0a' } },
    { type: 'marker.add', marker: { id: 'm2', time: 3, label: '开头' } },
  ]);
  assert.equal(d.markers!.length, 2);
  assert.equal(d.markers![0].time, 3, '标记按时间自动排序');

  d = applyActions(d, [{ type: 'marker.update', id: 'm1', patch: { label: '名场面' } }]);
  assert.equal(d.markers!.find((m) => m.id === 'm1')!.label, '名场面');

  d = applyActions(d, [{ type: 'marker.remove', id: 'm2' }]);
  assert.equal(d.markers!.length, 1);

  assert.equal(validateActions([{ type: 'marker.add', marker: { time: -5, label: '坏' } }]).ok, false);
  assert.equal(validateActions([{ type: 'marker.add', marker: { time: 2, label: '好标记' } }]).ok, true);
});

test('预览与导出共享几何：默认主轨铺满、裁剪与缩放的坐标自洽', async () => {
  const { computeLayerGeometry, getActivePreviewLayers } = await import('../shared/transform');
  const { doc, mainId } = seededProject();
  const mainItem = doc.items[0];
  const g0 = computeLayerGeometry(doc, mainItem);
  assert.equal(Math.round(g0.left), 0);
  assert.equal(Math.round(g0.top), 0);
  assert.equal(Math.round(g0.width), 1280);
  assert.equal(Math.round(g0.height), 720, '默认主轨应铺满画布');

  // 裁左 20% 时可见块左边缘右移 256px，宽度变 1024
  const gCrop = computeLayerGeometry(doc, { ...mainItem, crop: { l: 0.2, t: 0, r: 0, b: 0 } });
  assert.ok(Math.abs(gCrop.left - 256) < 1e-6, `裁左20%左边缘应在256px，实际 ${gCrop.left}`);
  assert.ok(Math.abs(gCrop.width - 1024) < 1e-6);

  // 叠加轨元素进入 overlays，不进主轨背景
  const v2Id = doc.trackOrder.find((id) => doc.tracks[id].kind === 'video' && id !== mainId)!;
  const withOverlay = applyActions(doc, [
    { type: 'clip.add', item: { track: v2Id, kind: 'video', assetId: 'a1', name: '画中画', start: 0, duration: 5, srcIn: 0, speed: 1, x: 300, y: 200 } },
  ]);
  const layers = getActivePreviewLayers(withOverlay, 1);
  assert.equal(layers.overlays.length, 1);
  assert.equal(layers.background?.id, mainItem.id);
});

test('素材落点转换：拖到预览区用指定位置并放叠加轨，图片贴纸时长不被源5秒卡死', () => {
  const { doc, mainId } = seededProject();
  const stickerAsset = { ...asset, id: 'st1', name: '贴图.png', kind: 'image' as const, duration: 5, width: 200, height: 200, hasAudio: false };
  const withStickerAsset = applyActions(doc, [{ type: 'assets.add', assets: [stickerAsset] }]);
  const actions = libraryItemToActions(
    { id: 'libst', name: '星贴纸', category: 'sticker', kind: 'file', filePath: 'C:\fake\star.png', duration: 5, width: 200, height: 200, hasAudio: false, assetKind: 'image', createdAt: '' },
    withStickerAsset, { target: 'timeline', pos: { x: 400, y: 220 }, playhead: 3 },
  );
  const next = applyActions(withStickerAsset, actions);
  const st = next.items.find((it) => it.name === '星贴纸')!;
  assert.ok(st && st.track !== mainId, '拖到预览区的贴纸放在叠加轨而非抢主轨');
  assert.equal(st.start, 3);
  assert.equal(st.x, 400);
  assert.equal(st.y, 220);

  const stretched = applyActions(next, [{ type: 'clip.trim', id: st.id, start: st.start, duration: 9, srcIn: 0 }]);
  assert.equal(stretched.items.find((it) => it.id === st.id)!.duration, 9, '贴纸图片可拉长到 9 秒不受素材5秒限制');
});
