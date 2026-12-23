import { createDraftApi, fetchDemoTalk, saveDraftApi } from '../api';
import { applyActions } from '../../../shared/reducer';
import { getMainTrackId } from '../../../shared/types';
import { buildCaptionTrackActions } from '../../../shared/transcript';
import { useStore } from '../store';

export async function openDemoTalkDraft(): Promise<void> {
  const [demo, created] = await Promise.all([
    fetchDemoTalk(),
    createDraftApi('示例草稿'),
  ]);
  const mainId = getMainTrackId(created.doc);
  if (!mainId) throw new Error('新建草稿没有主视频轨');
  const baseActions: import('../../../shared/actions').Action[] = [
    { type: 'assets.add', assets: [demo.asset] },
    {
      type: 'clip.add',
      item: { track: mainId, kind: 'video', assetId: demo.asset.id, name: demo.asset.name, start: 0, duration: demo.asset.duration, srcIn: 0, speed: 1 },
    },
  ];
  const withClip = applyActions(created.doc, baseActions);
  const nextDoc = applyActions(withClip, [
    { type: 'transcript.set', segments: demo.transcript },
    ...buildCaptionTrackActions(withClip, demo.transcript),
  ]);
  nextDoc.name = '示例草稿';
  const saved = await saveDraftApi(created.meta.id, nextDoc);
  useStore.getState().enterDraft(saved.meta, nextDoc, undefined);
  useStore.getState().showNotice('示例已载入，点击「生成删减建议」开始');
}
