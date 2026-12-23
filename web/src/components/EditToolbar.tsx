import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store';
import type { Action } from '../../../shared/actions';
import type { ClipItem, ProjectDoc } from '../../../shared/types';
import { endOf, getMainTrackId, roundTime, timelineDuration } from '../../../shared/types';
import {
  IconCursor, IconMagnet, IconMarker, IconPause, IconPlay, IconRedo,
  IconRipple, IconScissors, IconSplitLine, IconUndo,
} from './Icons';

function pickTargetClip(doc: ProjectDoc, selectedIds: string[], playhead: number): ClipItem | undefined {
  const selectedVideos = doc.items.filter((it) => selectedIds.includes(it.id) && it.kind === 'video');
  const inPlayhead = (it: ClipItem) => it.start + 0.05 < playhead && playhead < endOf(it) - 0.05;
  return selectedVideos.find(inPlayhead)
    ?? selectedVideos[0]
    ?? doc.items.find((it) => it.track === getMainTrackId(doc) && it.kind === 'video' && inPlayhead(it))
    ?? doc.items.find((it) => it.track === getMainTrackId(doc) && it.kind === 'video');
}

export function EditToolbar() {
  const toolMode = useStore((s) => s.toolMode);
  const autoCutInterval = useStore((s) => s.autoCutInterval);
  const stretchRetime = useStore((s) => s.stretchRetime);
  const snapEnabled = useStore((s) => s.snapEnabled);
  const magnetic = useStore((s) => s.magnetic);
  const playing = useStore((s) => s.playing);
  const canUndo = useStore((s) => s.history.past.length > 0);
  const canRedo = useStore((s) => s.history.future.length > 0);
  const [reversing, setReversing] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const [morePos, setMorePos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const close = () => setMoreOpen(false);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false); };
    window.addEventListener('click', close);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  useEffect(() => {
    const handler = () => toggleAutoCut();
    window.addEventListener('lingcut:toggle-autocut', handler);
    return () => window.removeEventListener('lingcut:toggle-autocut', handler);
  }, [toolMode]);

  const toggleAutoCut = () => {
    const s = useStore.getState();
    if (s.toolMode === 'auto-cut') {
      s.setToolMode('select');
      s.setPlaying(false);
      s.showNotice('已退出自动裁剪，恢复手动操作');
    } else {
      s.discardDraft();
      const dur = timelineDuration(s.doc());
      if (s.playhead >= dur - 0.2) s.setPlayhead(0);
      s.setToolMode('auto-cut');
      s.setPlaying(true);
      s.showNotice(`自动裁剪已开启：播放头每前进 ${s.autoCutInterval}s 就在当前帧自动切一刀（空格暂停）`);
    }
  };

  const splitAtPlayhead = () => {
    const s = useStore.getState();
    const d = s.doc();
    const t = roundTime(Math.round(s.playhead * d.fps) / d.fps);
    const selectedV = d.items.filter((it) => s.selectedIds.includes(it.id) && it.kind === 'video' && it.start + 0.05 < t && t < endOf(it) - 0.05);
    const targets = selectedV.length
      ? selectedV
      : d.items.filter((it) => it.track === getMainTrackId(d) && it.kind === 'video' && it.start + 0.05 < t && t < endOf(it) - 0.05);
    if (!targets.length) {
      s.showNotice('播放头当前不在任何可切的视频片段内部，请先移动播放头到片段上');
      return;
    }
    s.commit(targets.map((it) => ({ type: 'clip.split', id: it.id, at: t })));
    s.showNotice(`已在第 ${t.toFixed(2)} 秒（第 ${Math.round(t * d.fps)} 帧）切分 ${targets.length} 个片段`);
  };

  const insertFreeze = () => {
    const s = useStore.getState();
    const d = s.doc();
    const target = pickTargetClip(d, s.selectedIds, s.playhead);
    if (!target || target.kind !== 'video') {
      s.showNotice('请先在主轨放一个视频片段，或在轨道上选中要定格的片段');
      return;
    }
    if (target.speed === 0 || target.freeze) {
      s.showNotice('这已经是定格片段啦，直接拖动它左右边缘就能拉长或缩短定格时间');
      return;
    }
    const inside = target.start + 0.05 < s.playhead && s.playhead < endOf(target) - 0.05;
    const at = inside ? roundTime(Math.round(s.playhead * d.fps) / d.fps) : roundTime(target.start + target.duration / 2);
    s.setPlaying(false);
    s.commit([{ type: 'clip.freeze', id: target.id, at, duration: 2 }]);
    s.setPlayhead(at);
    s.setSelected([]);
    s.showNotice(`已在第 ${at.toFixed(2)} 秒插入 2 秒定格画面（可拖定格段边缘改时长）`);
  };

  const makeReverse = async () => {
    const s = useStore.getState();
    if (reversing) return;
    const d = s.doc();
    const selected = d.items.filter((it) => s.selectedIds.includes(it.id) && it.kind === 'video' && (it.speed ?? 1) > 0);
    const target = selected[0] ?? d.items.find((it) => it.track === getMainTrackId(d) && it.kind === 'video' && (it.speed ?? 1) > 0 && it.start <= s.playhead && endOf(it) >= s.playhead);
    if (!target || !target.assetId) {
      s.showNotice('请先选中一个要倒放的普通视频片段（定格片段无需倒放）');
      return;
    }
    const asset = d.assets.find((a) => a.id === target.assetId);
    if (!asset) {
      s.showNotice('找不到该片段对应的源素材');
      return;
    }
    if (target.duration * target.speed > 60) {
      s.showNotice('单次倒放源时长不能超过 60 秒，请先用「主动裁剪」切短一些再倒放');
      return;
    }
    setReversing(true);
    s.setPlaying(false);
    s.showNotice('正在用 FFmpeg 生成倒放片段（带倒放声音），首次需几秒…');
    try {
      const res = await fetch('/api/media/reverse', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset, srcIn: target.srcIn, duration: target.duration, speed: target.speed }),
      });
      const data = await res.json();
      if (!res.ok || !data.asset) throw new Error(data.error || '倒放生成失败');
      const newAsset = data.asset;
      const actions: Action[] = [
        { type: 'assets.add', assets: [newAsset] },
        {
          type: 'clip.patch',
          id: target.id,
          patch: {
            assetId: newAsset.id, srcIn: 0, speed: 1,
            duration: Math.min(target.duration, newAsset.duration) || target.duration,
            name: `${target.name.replace(/（倒放）$/, '')}（倒放）`,
            reversed: true,
          },
        },
      ];
      s.commit(actions);
      s.showNotice('倒放完成！现在这段片段正着播放就是倒放效果（Ctrl+Z 可还原）');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '倒放失败';
      s.showNotice(msg);
      s.pushMessage({ role: 'error', text: `倒放失败：${msg}` });
    } finally {
      setReversing(false);
    }
  };

  const addMarkerAtPlayhead = () => {
    const s = useStore.getState();
    const count = s.doc().markers?.length ?? 0;
    const mColor = ['#bf5af2', '#0a84ff', '#30d158', '#ff9f0a'][count % 4];
    s.commit([{ type: 'marker.add', marker: { time: s.playhead, label: `标记 ${count + 1}`, color: mColor } }]);
    s.showNotice(`已在 ${s.playhead.toFixed(2)}s 处打上标记（双击标尺小旗可改名/改色）`);
  };

  return (
    <div className="edit-toolbar" data-testid="edit-toolbar">
      <div className="et-row">
        <button className="et-play-btn" onClick={() => useStore.getState().setPlaying(!playing)} title="播放/暂停（空格）" data-testid="et-play">
          {playing ? <IconPause size={13} /> : <IconPlay size={13} />}
        </button>

        <div className="segment-group et-mode-group">
          <button
            className={`seg-btn seg-sm ${toolMode === 'select' ? 'seg-active' : ''}`}
            onClick={() => useStore.getState().setToolMode('select')}
            title="选择工具：点选、框选、拖动移动片段 (V)"
            data-testid="mode-select"
          >
            <IconCursor size={13} />选择
          </button>
          <button
            className={`seg-btn seg-sm ${toolMode === 'manual-cut' ? 'seg-active cut-active' : ''}`}
            onClick={() => useStore.getState().setToolMode('manual-cut')}
            title="主动裁剪：点击片段哪里就在哪里切一刀 (C)"
            data-testid="mode-manual-cut"
          >
            <IconScissors size={13} />主动裁剪
          </button>
          <button
            className={`seg-btn seg-sm ${toolMode === 'auto-cut' ? 'seg-active auto-cut-active' : ''}`}
            onClick={toggleAutoCut}
            title="自动裁剪：开启后自动播放，播放头播放到哪一帧就自动切在哪一帧。再点一次退出 (Shift+C)"
            data-testid="mode-auto-cut"
          >
            <span className={`auto-dot ${toolMode === 'auto-cut' ? 'live' : ''}`} />
            自动裁剪
          </button>
        </div>

        {toolMode === 'auto-cut' && (
          <div className="auto-cut-config">
            <span>每</span>
            <select value={autoCutInterval} onChange={(e) => useStore.getState().setAutoCutInterval(Number(e.target.value))} title="自动切分的间隔秒数">
              <option value={0.5}>0.5 秒</option>
              <option value={1}>1 秒</option>
              <option value={2}>2 秒</option>
            </select>
            <span>自动切一刀</span>
            {playing && <span className="live-badge">切分中</span>}
          </div>
        )}

        <span className="et-sep" />

        <button className="et-btn" onClick={splitAtPlayhead} title="立即在当前播放头所在帧切一刀（也可先暂停对帧再点）" data-testid="cut-at-playhead">
          <IconSplitLine size={13} />播放头切分
        </button>
        <button
          ref={moreBtnRef}
          className={`et-btn ${moreOpen ? 'et-on' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            if (moreOpen) { setMoreOpen(false); return; }
            const r = moreBtnRef.current?.getBoundingClientRect();
            if (r) setMorePos({ left: r.left, top: r.bottom + 6 });
            setMoreOpen(true);
          }}
          title="定格、倒放、拉伸变速"
          data-testid="more-tools-btn"
        >
          更多工具
        </button>
        {moreOpen && morePos && createPortal(
          <div
            className="popover-surface et-more-portal"
            style={{ left: morePos.left, top: morePos.top }}
            data-testid="more-tools-menu"
            onClick={(e) => e.stopPropagation()}
          >
            <button className="vd-item" data-testid="btn-freeze" onClick={() => { insertFreeze(); setMoreOpen(false); }}>定格画面</button>
            <button className="vd-item" data-testid="btn-reverse" disabled={reversing} onClick={() => { makeReverse(); setMoreOpen(false); }}>{reversing ? '生成中…' : '倒放片段'}</button>
            <button className={`vd-item ${stretchRetime ? 'active-soft' : ''}`} data-testid="btn-stretch-retime" onClick={() => {
              useStore.getState().setStretchRetime(!stretchRetime);
              useStore.getState().showNotice(!stretchRetime ? '已开启拉伸变速：拖动边缘变为慢放/快放' : '已恢复普通修剪');
              setMoreOpen(false);
            }}>拉伸变速</button>
          </div>,
          document.body,
        )}
        <button className="et-btn" onClick={addMarkerAtPlayhead} title="在当前播放头位置打一个标记旗子 (M)。单击旗子跳转，双击编辑" data-testid="btn-marker">
          <IconMarker size={13} />标记 <kbd>M</kbd>
        </button>

        <div className="et-right">
          <button className={`toggle-pill ${snapEnabled ? 'pill-on' : ''}`} onClick={() => useStore.getState().setSnapEnabled(!snapEnabled)} title="对齐吸附（S 切换；拖动按住 Alt 临时关闭）">
            <IconMagnet size={12} />吸附
          </button>
          <button className={`toggle-pill ${magnetic ? 'pill-on' : ''}`} onClick={() => useStore.getState().setMagnetic(!magnetic)} title="磁吸波纹：删除片段自动闭合空隙">
            <IconRipple size={12} />磁吸
          </button>
          <button className="icon-btn icon-btn-sm" onClick={() => useStore.getState().undo()} disabled={!canUndo} title="撤销 (Ctrl+Z)" aria-label="撤销"><IconUndo size={14} /></button>
          <button className="icon-btn icon-btn-sm" onClick={() => useStore.getState().redo()} disabled={!canRedo} title="重做 (Ctrl+Y)" aria-label="重做"><IconRedo size={14} /></button>
        </div>
      </div>
    </div>
  );
}
