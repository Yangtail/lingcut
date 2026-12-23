import { useEffect, useMemo, useRef, useState } from 'react';
import type { CutSuggestion, TranscriptSegment } from '../../../shared/types';
import { getMainTrackId, itemsOnTrack, roundTime, timelineDuration } from '../../../shared/types';
import {
  DEFAULT_FILLERS, buildCaptionTrackActions, buildSilenceSuggestions, effectiveCutSeconds,
  findFillerSuggestions, findRepeatSuggestions, mapSourceToTimeline, mergeRanges,
  parseSrt, sourceCoverage, timelineToSource, uncoveredSourceRanges,
} from '../../../shared/transcript';
import {
  aiSuggestCutsApi, detectSilencesApi, fetchAsrJob, startAsrApi, type AsrJobInfo,
} from '../api';
import { useStore } from '../store';
import { openDemoTalkDraft } from '../utils/demoLoader';
import { IconChevronUp, IconClose, IconPlay, IconSparkles } from './Icons';

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function HighlightedText({ text, fillers }: { text: string; fillers: string[] }) {
  const valid = fillers.filter(Boolean).sort((a, b) => b.length - a.length);
  if (!valid.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${valid.map(escapeRe).join('|')})`, 'g'));
  return (
    <>
      {parts.map((p, i) => (valid.includes(p) ? <mark key={i} className="rc-filler-hl">{p}</mark> : <span key={i}>{p}</span>))}
    </>
  );
}

const fmtClock = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
};

const KIND_NAME: Record<CutSuggestion['kind'], string> = {
  silence: '停顿',
  filler: '口癖',
  repeat: '重复',
  ai: 'AI 建议',
};

export function RoughCutPanel() {
  const doc = useStore((s) => s.history.present);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const commit = useStore((s) => s.commit);
  const showNotice = useStore((s) => s.showNotice);
  const settings = useStore((s) => s.settings);
  const suggestions = useStore((s) => s.suggestions);
  const setSuggestions = useStore((s) => s.setSuggestions);
  const updateSuggestion = useStore((s) => s.updateSuggestion);
  const removeSuggestion = useStore((s) => s.removeSuggestion);

  const transcript = useMemo(() => doc.transcript ?? [], [doc.transcript]);
  const mainId = getMainTrackId(doc);
  const mainItems = useMemo(() => (mainId ? itemsOnTrack(doc, mainId).filter((it) => it.kind !== 'caption') : []), [doc, mainId]);
  const assetPath = useMemo(() => {
    const fromItem = mainItems.find((it) => it.assetId && doc.assets.find((a) => a.id === it.assetId)?.path)?.assetId;
    const itemAsset = fromItem ? doc.assets.find((a) => a.id === fromItem) : undefined;
    if (itemAsset?.path) return itemAsset.path;
    return doc.assets.find((a) => a.kind === 'video' || a.kind === 'audio')?.path ?? '';
  }, [mainItems, doc.assets]);

  const [tab, setTab] = useState<'script' | 'suggestions' | 'deleted'>('script');
  const [silenceThreshold, setSilenceThreshold] = useState(0.8);
  const [fillers, setFillers] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('lingcut.fillers');
      return raw ? JSON.parse(raw) : DEFAULT_FILLERS;
    } catch { return DEFAULT_FILLERS; }
  });
  const [fillerInput, setFillerInput] = useState('');
  const [asrJob, setAsrJob] = useState<AsrJobInfo | null>(null);
  const [asrErr, setAsrErr] = useState<string | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [showAiBox, setShowAiBox] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [editingSeg, setEditingSeg] = useState<{ id: string; text: string } | null>(null);
  const [collapsedRules, setCollapsedRules] = useState(false);

  const srtInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const autoScrolledRef = useRef<string>('');

  const saveFillers = (next: string[]) => {
    setFillers(next);
    try { localStorage.setItem('lingcut.fillers', JSON.stringify(next)); } catch { /* ignore */ }
  };

  useEffect(() => {
    if (!asrJob || asrJob.state === 'done' || asrJob.state === 'error') return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const j = await fetchAsrJob(asrJob.id);
        if (stopped) return;
        setAsrJob(j);
        if (j.state === 'done') {
          clearInterval(timer);
          const segs = j.segments ?? [];
          if (!segs.length) {
            setAsrErr('没有识别到清晰人声。如果背景乐很大声，建议先关闭音乐或换用 small 模型。');
            return;
          }
          const curDoc = useStore.getState().doc();
          useStore.getState().commit([
            { type: 'transcript.set', segments: segs },
            ...buildCaptionTrackActions(curDoc, segs),
          ]);
          useStore.getState().setSuggestions([]);
          setTab('script');
          useStore.getState().showNotice(`已识别 ${segs.length} 句并铺到字幕轨`);
        } else if (j.state === 'error') {
          clearInterval(timer);
          setAsrErr(j.error || '语音识别失败');
        }
      } catch (err) {
        if (!stopped) {
          clearInterval(timer);
          setAsrErr(err instanceof Error ? err.message : String(err));
        }
      }
    }, 900);
    return () => { stopped = true; clearInterval(timer); };
  }, [asrJob?.id, asrJob?.state]);

  const currentSource = timelineToSource(doc, mainId ?? '', playhead);
  const activeSegId = currentSource !== null
    ? transcript.find((s) => currentSource >= s.start && currentSource <= s.end)?.id
    : undefined;

  useEffect(() => {
    if (!playing || !activeSegId || tab !== 'script') return;
    if (autoScrolledRef.current === activeSegId) return;
    autoScrolledRef.current = activeSegId;
    const el = listRef.current?.querySelector(`[data-seg-id="${activeSegId}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeSegId, playing, tab]);

  const onDemo = async () => {
    if (demoBusy) return;
    setDemoBusy(true);
    try {
      await openDemoTalkDraft();
      setTab('script');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '示例口播生成失败');
    } finally {
      setDemoBusy(false);
    }
  };

  const onRunAsr = async (model: 'base' | 'small') => {
    setAsrErr(null);
    if (!assetPath) {
      showNotice('请先导入视频素材');
      return;
    }
    if (!mainItems.length) {
      showNotice('主视频轨上还没有素材，请先导入视频');
      return;
    }
    try {
      const { jobId } = await startAsrApi(assetPath, model);
      const j = await fetchAsrJob(jobId);
      setAsrJob(j);
    } catch (err) {
      setAsrErr(err instanceof Error ? err.message : String(err));
    }
  };

  const onLocalScan = async () => {
    if (!transcript.length) {
      showNotice('请先生成或导入文稿');
      return;
    }
    setScanBusy(true);
    try {
      let audioSil: Array<{ start: number; end: number }> = [];
      if (assetPath) {
        const r = await detectSilencesApi(assetPath, silenceThreshold);
        audioSil = r.silences;
      }
      const textGaps: Array<{ start: number; end: number }> = [];
      for (let i = 1; i < transcript.length; i++) {
        const gap = { start: transcript[i - 1].end, end: transcript[i].start };
        if (gap.end - gap.start >= silenceThreshold) textGaps.push(gap);
      }
      const allSil = mergeRanges([...audioSil, ...textGaps], 0.15, silenceThreshold);
      const local = [
        ...buildSilenceSuggestions(allSil, silenceThreshold),
        ...findFillerSuggestions(transcript, fillers),
        ...findRepeatSuggestions(transcript),
      ].sort((a, b) => a.srcStart - b.srcStart);
      setSuggestions(local);
      setTab('suggestions');
      const preChecked = local.filter((s) => s.selected).length;
      showNotice(`扫描出 ${local.length} 处建议（默认勾选 ${preChecked} 处有把握的），点「试听」核对后应用`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '扫描失败');
    } finally {
      setScanBusy(false);
    }
  };

  const onAiSuggest = async () => {
    if (!transcript.length) { showNotice('请先生成文稿'); return; }
    if (settings.provider !== 'openai' || !settings.baseUrl || !settings.model) {
      setShowAiBox(true);
      return;
    }
    setAiBusy(true);
    try {
      const { suggestions: aiList } = await aiSuggestCutsApi(transcript, settings, aiInstruction.trim() || undefined);
      const rest = suggestions.filter((s) => !aiList.some((n) => n.srcStart < s.srcEnd && s.srcStart < n.srcEnd));
      setSuggestions([...rest, ...aiList].sort((a, b) => a.srcStart - b.srcStart));
      setTab('suggestions');
      showNotice(aiList.length ? `AI 挑出 ${aiList.length} 句候选删减，已放入建议清单等你勾选` : 'AI 审阅后认为没有明显该删的句子');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'AI 语义精简失败');
    } finally {
      setAiBusy(false);
    }
  };

  const applySuggestions = () => {
    const chosen = suggestions.filter((s) => s.selected);
    if (!chosen.length || !mainId) return;
    const ranges = mergeRanges(chosen.map((s) => ({ start: s.srcStart, end: s.srcEnd })), 0.06, 0.05);
    commit([{ type: 'clip.cutSourceRanges', trackId: mainId, ranges }]);
    const nextDur = timelineDuration(useStore.getState().doc());
    if (useStore.getState().playhead > nextDur) useStore.getState().setPlayhead(nextDur);
    useStore.getState().setPlaying(false);
    useStore.getState().stopPreviewCuts();
    const saved = effectiveCutSeconds(ranges, doc, mainId);
    setSuggestions(suggestions.filter((s) => !s.selected));
    showNotice(`已剪掉约 ${saved.toFixed(1)} 秒（${ranges.length} 段），可按 Ctrl+Z 整批撤回，或在「已删」里单条恢复`);
  };

  const previewCutEffect = () => {
    if (!mainId) return;
    const chosen = suggestions.filter((s) => s.selected);
    if (!chosen.length) { showNotice('请先勾选想预演的删减项'); return; }
    const timelineRanges = chosen.flatMap((s) => mapSourceToTimeline(doc, mainId, s.srcStart, s.srcEnd));
    useStore.getState().setPlayhead(0);
    useStore.getState().startPreviewCuts(mergeRanges(timelineRanges, 0.05, 0.05));
  };

  const deleteSegment = (seg: TranscriptSegment) => {
    if (!mainId) return;
    commit([{ type: 'clip.cutSourceRanges', trackId: mainId, ranges: [{ start: seg.start, end: seg.end }] }]);
    showNotice(`已删除这句话（源 ${seg.start.toFixed(1)}s–${seg.end.toFixed(1)}s），可在「已删」恢复或 Ctrl+Z 撤回`);
  };

  const restoreSeg = (seg: TranscriptSegment) => {
    if (!mainId) return;
    const missing = uncoveredSourceRanges(doc, mainId, seg.start, seg.end);
    if (!missing.length) return;
    commit(missing.map((r) => ({ type: 'clip.restoreSourceRange' as const, trackId: mainId, srcStart: r.start, srcEnd: r.end })));
    showNotice('已恢复原话位置（插回相邻句之间，后续片段自动顺延）');
  };

  const deletedList = useMemo(() => {
    if (!mainId || !transcript.length) return [];
    const allMissing: Array<{ start: number; end: number }> = [];
    for (const seg of transcript) {
      if (sourceCoverage(doc, mainId, seg.start, seg.end) < 0.99) {
        allMissing.push(...uncoveredSourceRanges(doc, mainId, seg.start, seg.end));
      }
    }
    const merged = mergeRanges(allMissing, 0.05, 0.12);
    return merged.map((r) => {
      const overlapSeg = transcript.find((s) => s.start < r.end && s.end > r.start);
      const full = overlapSeg && r.start <= overlapSeg.start + 0.06 && r.end >= overlapSeg.end - 0.06;
      return { ...r, text: full ? overlapSeg!.text : `（部分被删）${overlapSeg?.text ?? ''}` };
    });
  }, [doc, mainId, transcript]);

  const restoreAll = () => {
    if (!mainId || !deletedList.length) return;
    commit(deletedList.map((r) => ({ type: 'clip.restoreSourceRange' as const, trackId: mainId, srcStart: r.start, srcEnd: r.end })));
    showNotice(`已恢复全部 ${deletedList.length} 段删减`);
  };

  const selectedCount = suggestions.filter((s) => s.selected).length;
  const selectedSaved = mainId ? effectiveCutSeconds(suggestions.filter((s) => s.selected).map((s) => ({ start: s.srcStart, end: s.srcEnd })), doc, mainId) : 0;
  const totalDurationNow = timelineDuration(doc);
  const asrRunning = Boolean(asrJob && (asrJob.state === 'loading-model' || asrJob.state === 'extracting-audio' || asrJob.state === 'transcribing'));

  return (
    <aside className="chat-panel rc-panel" data-area="文稿粗剪面板">
      <div className="panel-header rc-header">
        <div className="panel-title">
          <div className="segment-group panel-mode-seg">
            <button className="seg-btn seg-active" data-testid="left-mode-rough">文稿</button>
            <button className="seg-btn" onClick={() => useStore.getState().setLeftPanelMode('chat')} data-testid="left-mode-chat">对话</button>
          </div>
        </div>
        <button className="collapse-arrow-btn" onClick={() => useStore.getState().togglePanel('chat')} title="收起文稿面板为左侧窄条（点窄条箭头可展开）" aria-label="收起文稿面板" data-testid="collapse-chat-btn">
          <span style={{ display: 'inline-flex', transform: 'rotate(-90deg)' }}><IconChevronUp size={14} /></span>
        </button>
      </div>

      <div className="rc-body">
        {/* 文稿来源工具条 */}
        <div className="rc-source-bar">
          <button className="btn btn-xs btn-primary-soft" onClick={() => onRunAsr('base')} disabled={asrRunning || !assetPath} data-testid="rc-asr-base" title="识别当前主轨素材的人声并生成文稿">
            {asrRunning ? '识别中…' : '识别文稿'}
          </button>
          <select className="rc-mini-select" value="" onChange={(e) => { if (e.target.value) onRunAsr(e.target.value as 'base' | 'small'); }} disabled={asrRunning} title="选择识别模型：标准速度快，精细准确率高">
            <option value="">模型</option>
            <option value="base">标准模型</option>
            <option value="small">精细模型</option>
          </select>
          <button className="btn btn-xs btn-secondary" onClick={() => srtInputRef.current?.click()} title="从 SRT 字幕文件导入文稿">导入字幕</button>
          <input
            ref={srtInputRef}
            type="file"
            accept=".srt,.txt"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              const text = await file.text();
              const segs = parseSrt(text);
              if (!segs.length) { showNotice('未解析到字幕内容，请检查文件格式'); return; }
              commit([
                { type: 'transcript.set', segments: segs },
                ...buildCaptionTrackActions(doc, segs),
              ]);
              setSuggestions([]);
              setTab('script');
              showNotice(`已导入 ${segs.length} 句并铺到字幕轨`);
            }}
          />
        </div>

        {asrRunning && (
          <div className="rc-progress-card" data-testid="rc-asr-progress">
            <div className="rc-progress-row">
              <span className="spinner" />
              <span>{asrJob?.message}</span>
            </div>
            {asrJob?.progress !== null && asrJob?.progress !== undefined && (
              <div className="rc-progress-track"><div className="rc-progress-fill" style={{ width: `${asrJob.progress}%` }} /></div>
            )}
            <p className="rc-hint">首次使用需下载模型文件，完成后自动保存在本机。</p>
          </div>
        )}
        {asrErr && (
          <div className="rc-error-box">
            <div>{asrErr}</div>
            <div className="rc-row-btns">
              <button className="btn btn-xs btn-secondary" onClick={() => setAsrErr(null)}>知道了</button>
              <button className="btn btn-xs btn-secondary" onClick={() => onRunAsr('small')}>换精细模型重试</button>
            </div>
          </div>
        )}

        {/* 粗剪规则区 */}
        <div className={`rc-rules glass-panel ${collapsedRules ? 'collapsed' : ''}`}>
          <div className="rc-rules-head" onClick={() => setCollapsedRules(!collapsedRules)}>
            <span>删减规则</span>
            <span className="rc-collapse-icon" style={{ transform: collapsedRules ? 'rotate(180deg)' : undefined }}><IconChevronUp size={13} /></span>
          </div>
          {!collapsedRules && (
            <div className="rc-rules-body">
              <div className="rc-rule-line" title="每处停顿自动保留 0.16 秒间隔">
                <label>停顿超过</label>
                <select value={silenceThreshold} onChange={(e) => setSilenceThreshold(Number(e.target.value))} className="rc-mini-select" data-testid="rc-silence-threshold">
                  <option value={0.5}>0.5 秒</option>
                  <option value={0.8}>0.8 秒</option>
                  <option value={1.2}>1.2 秒</option>
                  <option value={1.5}>1.5 秒</option>
                </select>
                <label>删除</label>
              </div>
              <div className="rc-fillers-row">
                <span className="rc-label">口癖词</span>
                <div className="rc-chips">
                  {fillers.map((f) => (
                    <span key={f} className="rc-chip">{f}<button onClick={() => saveFillers(fillers.filter((x) => x !== f))} aria-label={`移除口癖词${f}`}>×</button></span>
                  ))}
                  <input
                    className="rc-chip-input"
                    placeholder="+ 加词"
                    value={fillerInput}
                    onChange={(e) => setFillerInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && fillerInput.trim()) {
                        saveFillers(Array.from(new Set([...fillers, fillerInput.trim()])));
                        setFillerInput('');
                      }
                    }}
                    onBlur={() => { if (fillerInput.trim()) { saveFillers(Array.from(new Set([...fillers, fillerInput.trim()]))); setFillerInput(''); } }}
                  />
                </div>
              </div>
              <div className="rc-scan-btns">
                <button className="btn btn-primary btn-block" onClick={onLocalScan} disabled={scanBusy || !transcript.length} data-testid="rc-scan-btn">
                  {scanBusy ? '正在分析…' : '生成删减建议'}
                </button>
                <button className="btn btn-xs btn-secondary btn-block rc-ai-btn" onClick={() => setShowAiBox(!showAiBox)} disabled={!transcript.length} title="用已配置的模型挑出跑题或重复句，加入建议清单" data-testid="rc-ai-toggle">
                  <IconSparkles size={12} />{aiBusy ? 'AI 分析中…' : 'AI 精简'}
                </button>
              </div>
              {showAiBox && (
                <div className="rc-ai-box">
                  <p className="rc-hint">AI 的建议会先进入清单，确认后才会应用到时间轴。需先配置模型接口。</p>
                  <input className="rc-ai-input" placeholder="补充要求（可选），如：删掉跑题闲聊" value={aiInstruction} onChange={(e) => setAiInstruction(e.target.value)} />
                  <div className="rc-row-btns">
                    <button className="btn btn-xs btn-primary" onClick={onAiSuggest} disabled={aiBusy} data-testid="rc-ai-run">
                      {aiBusy ? '分析中…' : '生成建议'}
                    </button>
                    {settings.provider !== 'openai' && (
                      <button className="btn btn-xs btn-secondary" onClick={() => useStore.getState().setSettingsOpen(true)}>模型设置</button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Tab 切换 */}
        <div className="rc-tabs segment-group">
          <button className={`seg-btn ${tab === 'script' ? 'seg-active' : ''}`} onClick={() => setTab('script')} data-testid="rc-tab-script">文稿 {transcript.length}</button>
          <button className={`seg-btn ${tab === 'suggestions' ? 'seg-active' : ''}`} onClick={() => setTab('suggestions')} data-testid="rc-tab-suggestions">
            建议 {suggestions.length}
          </button>
          <button className={`seg-btn ${tab === 'deleted' ? 'seg-active' : ''}`} onClick={() => setTab('deleted')} data-testid="rc-tab-deleted">已删 {deletedList.length}</button>
        </div>

        {/* 文稿 Tab */}
        {tab === 'script' && (
          <>
            <div className="rc-sub-toolbar">
              <span className="rc-hint">单击定位 · ▶ 试听 · 双击编辑</span>
              <div className="rc-sub-btns">
                <button className="btn btn-xs btn-secondary" disabled={!transcript.length} title="用当前保留的文稿重新生成字幕轨片段（会覆盖字幕轨原有内容）" onClick={() => {
                  const actions = buildCaptionTrackActions(doc, transcript);
                  if (actions.length) { commit(actions); showNotice('已写入字幕轨'); }
                }}>生成字幕</button>
              </div>
            </div>
            <div className="rc-list" ref={listRef} data-testid="rc-transcript-list">
              {!transcript.length ? (
                <div className="rc-empty-state">
                  <b>还没有文稿</b>
                  <button className="btn btn-primary btn-block" onClick={onDemo} disabled={demoBusy} data-testid="rc-empty-demo">
                    {demoBusy ? '正在载入示例…' : '载入示例素材'}
                  </button>
                  <button className="btn btn-secondary btn-block" onClick={() => onRunAsr('base')} disabled={asrRunning}>
                    识别文稿
                  </button>
                  <button className="btn btn-secondary btn-block" onClick={() => srtInputRef.current?.click()}>
                    导入字幕
                  </button>
                  <small>所有删减均可撤销或单独恢复，不会修改原素材。</small>
                </div>
              ) : (
                transcript.map((seg, idx) => {
                  const cov = mainId ? sourceCoverage(doc, mainId, seg.start, seg.end) : 1;
                  const isDeleted = cov < 0.35;
                  const isPart = !isDeleted && cov < 0.85;
                  const mapped = mainId ? mapSourceToTimeline(doc, mainId, seg.start, seg.end) : [];
                  const jumpToSeg = () => {
                    if (isDeleted || !mapped.length) return;
                    const s = useStore.getState();
                    s.stopPreviewCuts();
                    s.clearAuditRange();
                    s.setPlayhead(mapped[0].start);
                  };
                  return (
                    <div
                      key={seg.id}
                      data-seg-id={seg.id}
                      className={`rc-seg-row ${isDeleted ? 'is-deleted' : ''} ${activeSegId === seg.id ? 'is-active' : ''}`}
                      onClick={jumpToSeg}
                      title="单击定位到这句（按空格播放） · 点 ▶ 试听本句 · 双击文字改字"
                    >
                      <div className="rc-seg-meta">
                        <span className="rc-seg-time">{fmtClock(seg.start)}</span>
                        <span className="rc-seg-idx">#{idx + 1}</span>
                        {isDeleted && <span className="rc-badge badge-del">已删</span>}
                        {isPart && <span className="rc-badge badge-part">部分删</span>}
                        <div className="rc-seg-btns" onClick={(e) => e.stopPropagation()}>
                          {!isDeleted && (
                            <button
                              className="icon-btn icon-btn-sm"
                              title="试听这一句（播完自动停）"
                              onClick={() => {
                                if (!mapped.length) return;
                                useStore.getState().playAuditRange({ start: mapped[0].start, end: mapped[mapped.length - 1].end });
                              }}
                            ><IconPlay size={11} /></button>
                          )}
                          {isDeleted || isPart ? (
                            <button className="btn btn-xs btn-secondary" onClick={() => restoreSeg(seg)}>恢复</button>
                          ) : (
                            <button className="btn btn-xs btn-danger-soft" onClick={() => deleteSegment(seg)} data-testid={`rc-del-seg-${idx}`}>删</button>
                          )}
                        </div>
                      </div>
                      {editingSeg?.id === seg.id ? (
                        <input
                          className="rc-seg-edit-input"
                          autoFocus
                          value={editingSeg.text}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setEditingSeg({ id: seg.id, text: e.target.value })}
                          onBlur={() => {
                            if (editingSeg.text.trim()) commit([{ type: 'transcript.updateText', id: seg.id, text: editingSeg.text }]);
                            setEditingSeg(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                            if (e.key === 'Escape') setEditingSeg(null);
                          }}
                        />
                      ) : (
                        <div className="rc-seg-text" onDoubleClick={(e) => { e.stopPropagation(); setEditingSeg({ id: seg.id, text: seg.text }); }} title="双击修改文字（用于修正错别字或导出字幕）">
                          <HighlightedText text={seg.text} fillers={fillers} />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {/* 建议清单 Tab */}
        {tab === 'suggestions' && (
          <>
            <div className="rc-sub-toolbar">
              <label className="rc-check-all">
                <input
                  type="checkbox"
                  checked={suggestions.length > 0 && selectedCount === suggestions.length}
                  onChange={(e) => setSuggestions(suggestions.map((s) => ({ ...s, selected: e.target.checked })))}
                />
                全选
              </label>
              <div className="rc-sub-btns">
                <button className="btn btn-xs btn-secondary" disabled={!suggestions.some((s) => s.approx)} onClick={() => setSuggestions(suggestions.map((s) => (s.approx ? { ...s, selected: true } : s)))} title="勾选所有标「估」的句内估算位置项（建议先试听确认）">勾选估算项</button>
                <button className="btn btn-xs btn-secondary" disabled={!selectedCount} title="播放时自动跳过勾选的区间，时间轴暂不修改" onClick={previewCutEffect} data-testid="rc-preview-cuts">预演效果</button>
              </div>
            </div>
            <div className="rc-list" data-testid="rc-suggestion-list">
              {!suggestions.length ? (
                <div className="rc-empty-state compact">
                  <p>建议清单已清空。你可以回到文稿逐句审片，或重新扫描一遍素材。</p>
                  <div className="rc-row-btns">
                    <button className="btn btn-xs btn-secondary" onClick={() => setTab('script')}>返回文稿</button>
                    <button className="btn btn-primary btn-xs" onClick={onLocalScan} disabled={scanBusy || !transcript.length}>重新扫描</button>
                  </div>
                </div>
              ) : (
                suggestions.map((s) => (
                  <div
                    key={s.id}
                    className={`rc-sg-card ${s.selected ? 'is-checked' : ''}`}
                    data-testid="rc-sg-card"
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('button, input')) return;
                      if (window.getSelection()?.toString()) return;
                      updateSuggestion(s.id, { selected: !s.selected });
                    }}
                    title="点击卡片可切换勾选"
                  >
                    <div className="rc-sg-top">
                      <input type="checkbox" checked={s.selected} onChange={(e) => updateSuggestion(s.id, { selected: e.target.checked })} aria-label="勾选该建议" />
                      <span className={`rc-kind kind-${s.kind}`}>{KIND_NAME[s.kind]}</span>
                      <b className="rc-sg-label">{s.label}</b>
                      {s.approx && <span className="rc-approx-tag" title="句内估算时间位置，建议点「试听」确认切得准后再勾选">估</span>}
                      <button className="icon-btn icon-btn-sm rc-sg-ignore" title="从清单忽略此项" onClick={() => removeSuggestion(s.id)}><IconClose size={11} /></button>
                    </div>
                    {s.detail && <div className="rc-sg-detail">{s.detail}</div>}
                    <div className="rc-sg-bottom">
                      <span className="rc-sg-time">源 {s.srcStart.toFixed(1)}s–{s.srcEnd.toFixed(1)}s · 省 {(s.srcEnd - s.srcStart).toFixed(1)}s</span>
                      <button
                        className="btn btn-xs btn-secondary"
                        title="带上前后约 0.4 秒上下文试听这段，更容易判断删掉自不自然"
                        onClick={() => {
                          if (!mainId) return;
                          const mapped = mapSourceToTimeline(doc, mainId, s.srcStart, s.srcEnd);
                          if (mapped.length) {
                            useStore.getState().playAuditRange({
                              start: roundTime(Math.max(0, mapped[0].start - 0.45)),
                              end: roundTime(Math.min(timelineDuration(doc), mapped[mapped.length - 1].end + 0.35)),
                            });
                          }
                        }}
                        data-testid="rc-audition-btn"
                      >试听</button>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="rc-apply-bar">
              <div className="rc-apply-stats">
                已选 <b>{selectedCount}</b> 处 · 预计剪掉 <b>{selectedSaved.toFixed(1)}s</b>
                <small>现片长 {totalDurationNow.toFixed(1)}s → 剪后约 {(totalDurationNow - selectedSaved).toFixed(1)}s</small>
              </div>
              <button className="btn btn-primary btn-block" disabled={!selectedCount} onClick={applySuggestions} data-testid="rc-apply-btn">
                应用删减
              </button>
              <p className="rc-hint">未勾选的建议保留在清单中，已删片段可在「已删」中恢复。</p>
            </div>
          </>
        )}

        {/* 已删 Tab */}
        {tab === 'deleted' && (
          <>
            <div className="rc-sub-toolbar">
              <span className="rc-hint">已从时间轴移除的片段</span>
              <button className="btn btn-xs btn-secondary" disabled={!deletedList.length} onClick={restoreAll}>全部恢复</button>
            </div>
            <div className="rc-list" data-testid="rc-deleted-list">
              {!deletedList.length ? (
                <div className="rc-empty-state compact"><p>没有已删除的片段。</p></div>
              ) : (
                deletedList.map((r, i) => (
                  <div key={`${r.start}-${i}`} className="rc-sg-card deleted-card" data-testid="rc-deleted-card">
                    <div className="rc-sg-top">
                      <span className="rc-badge badge-del">已删</span>
                      <b className="rc-sg-label">{r.start.toFixed(2)}s – {r.end.toFixed(2)}s</b>
                      <button
                        className="btn btn-xs btn-primary-soft rc-restore-one"
                        onClick={() => {
                          if (!mainId) return;
                          commit([{ type: 'clip.restoreSourceRange', trackId: mainId, srcStart: r.start, srcEnd: r.end }]);
                        }}
                      >恢复</button>
                    </div>
                    <div className="rc-sg-detail">{r.text}</div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
