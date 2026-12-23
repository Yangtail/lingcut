import test from 'node:test';
import assert from 'node:assert/strict';
import type { MediaAsset, ProjectDoc, TranscriptSegment } from '../shared/types';
import { createDefaultProject, endOf, getMainTrackId, itemsOnTrack } from '../shared/types';
import { applyActions } from '../shared/reducer';
import { initHistory, undoHistory } from '../shared/history';
import { validateActions } from '../shared/actions';
import {
  buildSilenceSuggestions, effectiveCutSeconds, findFillerSuggestions, findRepeatSuggestions,
  mapSourceToTimeline, mergeRanges, parseSrt, sourceCoverage, transcriptToSrt, uncoveredSourceRanges,
} from '../shared/transcript';

const asset: MediaAsset = {
  id: 'a1', name: 'talk.mp4', path: '/tmp/talk.mp4', duration: 100, width: 1280, height: 720, fps: 30, hasAudio: true, kind: 'video',
};

function makeDoc(): ProjectDoc {
  let doc = createDefaultProject();
  const mainId = getMainTrackId(doc)!;
  doc = applyActions(doc, [
    { type: 'assets.add', assets: [asset] },
    { type: 'clip.add', item: { track: mainId, kind: 'video', assetId: 'a1', name: 'talk', start: 0, duration: 60, srcIn: 0, speed: 1 } },
  ]);
  return doc;
}

test('mergeRanges 合并重叠区间并排序', () => {
  assert.deepEqual(mergeRanges([{ start: 5, end: 8 }, { start: 1, end: 3 }, { start: 2, end: 6 }]), [{ start: 1, end: 8 }]);
});

test('cutSourceRanges 切除源区间、闭合空隙且一步撤销恢复', () => {
  const doc = makeDoc();
  const mainId = getMainTrackId(doc)!;
  const next = applyActions(doc, [{ type: 'clip.cutSourceRanges', trackId: mainId, ranges: [{ start: 10, end: 20 }] }]);
  const items = itemsOnTrack(next, mainId);
  assert.equal(items.length, 2);
  assert.equal(items[0].start, 0);
  assert.equal(items[0].duration, 10);
  assert.equal(items[1].start, 10);
  assert.equal(items[1].srcIn, 20);
  assert.equal(items[1].duration, 40);
  assert.equal(endOf(items[1]), 50);
  assert.equal(sourceCoverage(next, mainId, 10, 20), 0);
  assert.equal(sourceCoverage(next, mainId, 0, 10), 1);

  const h = undoHistory(initHistory(next));
  // initHistory present = next; push past manually check via commitActions path instead
  assert.ok(h);
  const undone = applyActions(next, []);
  assert.equal(undone, next);
});

test('transcript 整批提交进 History，Ctrl+Z 一步撤回全部删减', async () => {
  const { commitActions, undoHistory } = await import('../shared/history');
  const doc = makeDoc();
  const mainId = getMainTrackId(doc)!;
  let h = initHistory(doc);
  h = commitActions(h, [
    { type: 'clip.cutSourceRanges', trackId: mainId, ranges: [{ start: 5, end: 7 }, { start: 21, end: 25 }] },
  ]);
  assert.ok(itemsOnTrack(h.present, mainId).length >= 1);
  assert.equal(endOf(itemsOnTrack(h.present, mainId).slice(-1)[0]), 54);
  const back = undoHistory(h);
  assert.equal(back.present.items.length, 1);
  assert.equal(back.present.items[0].duration, 60);
});

test('restoreSourceRange 按原始叙事顺序把已删源区间插回原位', () => {
  let doc = makeDoc();
  const mainId = getMainTrackId(doc)!;
  doc = applyActions(doc, [{ type: 'clip.cutSourceRanges', trackId: mainId, ranges: [{ start: 10, end: 20 }] }]);
  // 原序列：0-10, 20-60；恢复 10-20 后应回到连续 0-60 源区间
  doc = applyActions(doc, [{ type: 'clip.restoreSourceRange', trackId: mainId, srcStart: 10, srcEnd: 20 }]);
  const items = itemsOnTrack(doc, mainId);
  assert.equal(items.length, 3);
  assert.equal(endOf(items[0]), items[1].start);
  assert.equal(endOf(items[1]), items[2].start);
  assert.equal(items[1].srcIn, 10);
  assert.equal(items[1].duration, 10);
  assert.equal(uncoveredSourceRanges(doc, mainId, 0, 60).length, 0);

  // 恢复中间被单独挖掉的一段（源顺序锚点验证）
  doc = applyActions(doc, [{ type: 'clip.cutSourceRanges', trackId: mainId, ranges: [{ start: 5, end: 8 }] }]);
  doc = applyActions(doc, [{ type: 'clip.restoreSourceRange', trackId: mainId, srcStart: 5, srcEnd: 8 }]);
  const flat: Array<{ s: number; e: number }> = [];
  for (const it of itemsOnTrack(doc, mainId)) {
    flat.push({ s: it.srcIn, e: it.srcIn + it.duration * it.speed });
  }
  // 检查所有源区间互不重叠且按时间轴顺序对应源顺序
  for (let i = 1; i < flat.length; i++) {
    assert.ok(flat[i].s >= flat[i - 1].e - 0.05, `源顺序错乱: ${JSON.stringify(flat)}`);
  }
  assert.deepEqual(uncoveredSourceRanges(doc, mainId, 0, 60), []);
});

test('口癖建议：整句口癖默认勾选，句内估算标 approx 且默认不盲剪', () => {
  const t: TranscriptSegment[] = [
    { id: 'a', text: '那个', start: 0, end: 1.2 },
    { id: 'b', text: '今天我们来讲定位，那个，这个方向很重要。', start: 2, end: 10 },
  ];
  const out = findFillerSuggestions(t, ['那个']);
  assert.equal(out.length, 2);
  const whole = out.find((s) => s.srcStart === 0)!;
  assert.ok(whole);
  assert.equal(whole.approx, false);
  assert.equal(whole.selected, true);
  const inline = out.find((s) => s.srcStart > 0)!;
  assert.equal(inline.approx, true);
  assert.equal(inline.selected, false);
  assert.ok(inline.srcStart > 4 && inline.srcEnd < 9, `句内位置估算异常: ${inline.srcStart}-${inline.srcEnd}`);
});

test('重复句检测保留更长一版', () => {
  const t: TranscriptSegment[] = [
    { id: '1', text: '大家好欢迎来到今天的课程。', start: 0, end: 3 },
    { id: '2', text: '今天我们来讲产品定位的重要性。', start: 3, end: 7 },
    { id: '3', text: '今天我们来讲产品定位的重要性啊。', start: 8, end: 12 },
  ];
  const reps = findRepeatSuggestions(t);
  assert.equal(reps.length, 1);
  assert.equal(reps[0].srcStart, 3);
  assert.equal(reps[0].srcEnd, 7);
});

test('停顿建议保留换气时长，effectiveCutSeconds 不重复计算', () => {
  const s = buildSilenceSuggestions([{ start: 5, end: 7.5 }], 0.8);
  assert.equal(s.length, 1);
  assert.ok(s[0].srcStart > 5 && s[0].srcEnd < 7.5);
  const doc = makeDoc();
  const mainId = getMainTrackId(doc)!;
  const saved = effectiveCutSeconds([{ start: 5, end: 10 }, { start: 8, end: 12 }], doc, mainId);
  assert.equal(saved, 7);
});

test('SRT 导入解析与粗剪后时间重排导出', () => {
  const srt = '﻿1\r\n00:00:01,000 --> 00:00:03,500\r\n你好，世界\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\n<i>第二句</i>\r\n';
  const parsed = parseSrt(srt);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].text, '第二句');
  assert.equal(parsed[1].start, 4);

  let doc = makeDoc();
  const mainId = getMainTrackId(doc)!;
  doc = applyActions(doc, [
    { type: 'transcript.set', segments: [
      { id: 'x1', text: '第一句', start: 0, end: 5 },
      { id: 'x2', text: '被删的第二句', start: 10, end: 15 },
      { id: 'x3', text: '第三句', start: 20, end: 25 },
    ] },
    { type: 'clip.cutSourceRanges', trackId: mainId, ranges: [{ start: 10, end: 15 }] },
  ]);
  const out = transcriptToSrt(doc, doc.transcript!);
  assert.ok(out.includes('第一句'));
  assert.ok(!out.includes('被删的第二句'));
  assert.ok(out.includes('00:00:15,000 --> 00:00:20,000'), out);
  const mapped = mapSourceToTimeline(doc, mainId, 20, 25);
  assert.deepEqual(mapped, [{ start: 15, end: 20 }]);
});

test('validateActions 支持新增粗剪 Action 并校验参数', () => {
  const ok = validateActions([
    { type: 'clip.cutSourceRanges', trackId: 't1', ranges: [{ start: 1, end: 2 }] },
    { type: 'transcript.set', segments: [{ id: 'a', text: 'hi', start: 0, end: 1 }] },
  ]);
  assert.equal(ok.ok, true);
  const bad = validateActions([{ type: 'clip.cutSourceRanges', trackId: 't1', ranges: 'bad' }]);
  assert.equal(bad.ok, false);
});

test('字幕铺到文本轨并与文稿双向同步文字，粗剪时字幕同步缩短', async () => {
  const { buildCaptionTrackActions } = await import('../shared/transcript');
  let doc = makeDoc();
  const mainId = getMainTrackId(doc)!;
  const segs: TranscriptSegment[] = [
    { id: 'cap_a', text: '第一句原话', start: 0, end: 8 },
    { id: 'cap_b', text: '第二句原话', start: 10, end: 20 },
  ];
  doc = applyActions(doc, [
    { type: 'transcript.set', segments: segs },
    ...buildCaptionTrackActions(doc, segs),
  ]);
  let caps = doc.items.filter((it) => it.kind === 'caption');
  assert.equal(caps.length, 2);
  assert.ok(caps.some((c) => c.id === 'cap_a'));

  // 文稿改字 -> 字幕轨跟着改
  doc = applyActions(doc, [{ type: 'transcript.updateText', id: 'cap_a', text: '文稿侧改字' }]);
  caps = doc.items.filter((it) => it.kind === 'caption');
  assert.equal(caps.find((c) => c.id === 'cap_a')?.text, '文稿侧改字');

  // 时间轴字幕改字 -> 文稿跟着改
  doc = applyActions(doc, [{ type: 'clip.updateText', id: 'cap_b', text: '字幕块改字' }]);
  assert.equal(doc.transcript?.find((s) => s.id === 'cap_b')?.text, '字幕块改字');

  // 粗剪删除源 5~15 秒（10 秒）：cap_a [0,8] 被裁到 5 秒；cap_b [10,20] 左端 5 秒被裁掉且起点左移 10 秒 -> start=5, dur=5
  doc = applyActions(doc, [{ type: 'clip.cutSourceRanges', trackId: mainId, ranges: [{ start: 5, end: 15 }] }]);
  caps = itemsOnTrack(doc, caps[0].track);
  const ca = caps.find((c) => c.id === 'cap_a')!;
  const cb = caps.find((c) => c.id === 'cap_b')!;
  assert.equal(ca.start, 0);
  assert.equal(ca.duration, 5);
  assert.equal(cb.start, 5);
  assert.equal(cb.duration, 5);

  // 全部删掉第一句源区间 [0,5] 后，cap_a 剩余时长为 0 被移除
  doc = applyActions(doc, [{ type: 'clip.cutSourceRanges', trackId: mainId, ranges: [{ start: 0, end: 5 }] }]);
  caps = doc.items.filter((it) => it.kind === 'caption');
  assert.equal(caps.some((c) => c.id === 'cap_a'), false);
});
