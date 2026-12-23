import { createDefaultProject, getMainTrackId } from '../shared/types';
import { applyActions } from '../shared/reducer';
import { exportProject } from '../server/export';
import { probeMedia } from '../server/ffmpeg';

(async () => {
  const a = await probeMedia('.cache/samples/sample-testsrc-16s.mp4');
  const b = await probeMedia('.cache/samples/sample-bars-12s.mp4');
  const p0 = createDefaultProject();
  const m2 = getMainTrackId(p0)!;
  const c2 = p0.trackOrder.find((id) => p0.tracks[id].kind === 'caption')!;
  const p = applyActions(p0, [
    { type: 'assets.add', assets: [a, b] },
    { type: 'clip.add', item: { track: m2, kind: 'video', assetId: a.id, name: a.name, start: 0, duration: 3, srcIn: 2, speed: 1 } },
    { type: 'clip.add', item: { track: m2, kind: 'video', assetId: b.id, name: b.name, start: 3, duration: 4, srcIn: 1, speed: 1 } },
    { type: 'clip.caption', trackId: c2, start: 0.5, duration: 3, text: '缓存与字幕验证' },
  ]);
  const r1 = await exportProject(p);
  const r2 = await exportProject(p);
  console.log('export1', r1.ok, 'rendered=', r1.renderedSegments, 'reused=', r1.reusedSegments, 'note=', r1.note, 'path=', r1.outputPath);
  console.log('export2', r2.ok, 'rendered=', r2.renderedSegments, 'reused=', r2.reusedSegments);
})();
