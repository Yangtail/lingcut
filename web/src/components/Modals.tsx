import { useEffect, useState } from 'react';
import { useStore, type ModelSettings } from '../store';
import { exportSrtApi, exportVideo, testModelConnection, type ExportResponse } from '../api';
import { transcriptToSrt } from '../../../shared/transcript';
import { getMainTrackId, itemsOnTrack, timelineDuration } from '../../../shared/types';
import { IconCheck, IconClose, IconPlay } from './Icons';

const PRESETS = [
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: '本地 Ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
  { label: 'LM Studio', baseUrl: 'http://localhost:1234/v1', model: 'local-model' },
];

export function Modals() {
  const settingsOpen = useStore((s) => s.settingsOpen);
  const exportOpen = useStore((s) => s.exportOpen);
  const settings = useStore((s) => s.settings);
  const doc = useStore((s) => s.history.present);

  const [local, setLocal] = useState<ModelSettings>(settings);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<ExportResponse | null>(null);
  const [srtExporting, setSrtExporting] = useState(false);
  const [srtPath, setSrtPath] = useState<string | null>(null);

  useEffect(() => {
    if (settingsOpen) {
      setLocal(useStore.getState().settings);
      setTestResult(null);
    }
  }, [settingsOpen]);

  useEffect(() => {
    if (exportOpen) {
      setExportResult(null);
      setExporting(false);
      setSrtPath(null);
      setSrtExporting(false);
    }
  }, [exportOpen]);

  const mainId = getMainTrackId(doc);
  const mainItems = mainId ? itemsOnTrack(doc, mainId) : [];
  const captionsCount = doc.items.filter((it) => it.kind === 'caption' && !doc.tracks[it.track]?.hidden).length;

  return (
    <>
      {settingsOpen && (
        <div className="modal-backdrop modal-backdrop-anim" onClick={() => useStore.getState().setSettingsOpen(false)}>
          <div className="modal modal-card-anim" onClick={(e) => e.stopPropagation()} data-testid="settings-modal">
            <div className="modal-head">
              <div>
                <h3>模型与接口</h3>
                <p className="modal-subtitle">管理本地模式或外部模型接口</p>
              </div>
              <button className="close-circle-btn" onClick={() => useStore.getState().setSettingsOpen(false)} aria-label="关闭">
                <IconClose size={13} />
              </button>
            </div>

            <div className="segmented-wide">
              <button className={`seg-option ${local.provider === 'demo' ? 'seg-option-on' : ''}`} onClick={() => setLocal({ ...local, provider: 'demo' })}>
                本地模式
              </button>
              <button className={`seg-option ${local.provider === 'openai' ? 'seg-option-on' : ''}`} onClick={() => setLocal({ ...local, provider: 'openai' })}>
                模型接口
              </button>
            </div>
            <p className="mode-desc">
              {local.provider === 'demo'
                ? '语音识别、停顿与口癖扫描均在本机完成，不调用外部大模型。'
                : '用于「AI 精简」：把文稿发给所选模型生成候选删减建议，确认后才会应用。'}
            </p>

            <div className={local.provider === 'demo' ? 'dimmed-section' : ''}>
              <div className="preset-row">
                <span>预设</span>
                {PRESETS.map((p) => (
                  <button key={p.label} className="preset-chip" onClick={() => setLocal({ ...local, provider: 'openai', baseUrl: p.baseUrl, model: p.model })}>
                    {p.label}
                  </button>
                ))}
              </div>
              <label className="field-label">
                接口地址 Base URL
                <input value={local.baseUrl} placeholder="https://api.deepseek.com/v1 或 http://localhost:11434/v1" onChange={(e) => setLocal({ ...local, baseUrl: e.target.value })} />
              </label>
              <label className="field-label">
                API Key（本地 Ollama / LM Studio 可留空）
                <input type="password" value={local.apiKey} placeholder="sk-..." onChange={(e) => setLocal({ ...local, apiKey: e.target.value })} />
              </label>
              <label className="field-label">
                模型名称（建议选支持工具调用的模型）
                <input value={local.model} placeholder="deepseek-chat / qwen-plus / qwen2.5:7b" onChange={(e) => setLocal({ ...local, model: e.target.value })} />
              </label>
              <div className="test-row">
                <button
                  className="btn btn-sm btn-secondary"
                  disabled={testing || !local.baseUrl}
                  onClick={async () => {
                    setTesting(true);
                    setTestResult(null);
                    const r = await testModelConnection({ baseUrl: local.baseUrl, apiKey: local.apiKey, model: local.model });
                    setTestResult({ ok: r.ok, text: r.ok ? (r.message || '连接成功') : (r.error || '连接失败') });
                    setTesting(false);
                  }}
                >
                  {testing ? '正在测试…' : '测试连接'}
                </button>
                {testResult && <span className={testResult.ok ? 'test-ok' : 'test-fail'}>{testResult.text}</span>}
              </div>
            </div>

            <p className="modal-note">
              配置仅保存在本机，请求由本地后端转发。当前模型读取的是时间轴文字摘要与选中片段信息（不上传视频本体）。<code>skills/</code> 目录下的 Markdown 文件会自动作为内置 Skill 提供给模型。
            </p>

            <div className="modal-btns">
              <button className="btn btn-secondary" onClick={() => useStore.getState().setSettingsOpen(false)}>取消</button>
              <button className="btn btn-primary" onClick={async () => {
                useStore.getState().updateSettings(local);
                useStore.getState().setSettingsOpen(false);
              }}>保存</button>
            </div>
          </div>
        </div>
      )}

      {exportOpen && (
        <div className="modal-backdrop modal-backdrop-anim" onClick={() => { if (!exporting) useStore.getState().setExportOpen(false); }}>
          <div className="modal modal-card-anim" onClick={(e) => e.stopPropagation()} data-testid="export-modal">
            <div className="modal-head">
              <div>
                <h3>导出</h3>
                <p className="modal-subtitle">导出视频或 SRT 字幕文件</p>
              </div>
              <button className="close-circle-btn" disabled={exporting} onClick={() => useStore.getState().setExportOpen(false)} aria-label="关闭">
                <IconClose size={13} />
              </button>
            </div>

            <div className="export-summary">
              <div><span>导出主轨</span><b>{mainId ? `${doc.tracks[mainId]?.name || '主视频轨'} · ${mainItems.length} 段` : '无'}</b></div>
              <div><span>预计时长</span><b>{timelineDuration(doc).toFixed(2)} 秒</b></div>
              <div><span>画面规格</span><b>{doc.width}×{doc.height} · 30fps</b></div>
              <div><span>字幕烧录</span><b>{captionsCount} 条</b></div>
            </div>

            <div className="export-info">
              <p>文件保存在 <code>exports/</code> 目录。SRT 字幕会按当前时间轴自动对齐时间码，可导入剪映、Premiere 或达芬奇继续编辑。</p>
            </div>

            <div className="export-srt-box">
              <button
                className="btn btn-secondary btn-block"
                disabled={srtExporting || !doc.transcript?.length}
                onClick={async () => {
                  setSrtExporting(true);
                  try {
                    const content = transcriptToSrt(doc, doc.transcript!);
                    if (!content.trim()) { useStore.getState().showNotice('文稿片段均已被删除，暂无可导出的字幕'); return; }
                    const r = await exportSrtApi(doc.name || '字幕', content);
                    setSrtPath(r.outputPath);
                  } catch (err) {
                    useStore.getState().showNotice(err instanceof Error ? err.message : '导出 SRT 失败');
                  } finally {
                    setSrtExporting(false);
                  }
                }}
                data-testid="export-srt-btn"
              >
                {srtExporting ? '正在导出…' : '导出 SRT 字幕'}
              </button>
              {srtPath && (
                <p className="out-path" data-testid="srt-saved-path">
                  SRT 已保存：{srtPath}
                  {window.lingcutDesktop && (
                    <button className="btn btn-xs btn-secondary" onClick={() => window.lingcutDesktop!.showInFolder(srtPath)}>打开位置</button>
                  )}
                </p>
              )}
            </div>

            {exporting && (
              <div className="export-progress">
                <div className="spinner" />
                <span>FFmpeg 正在后台渲染，请稍候…</span>
              </div>
            )}

            {exportResult && (
              <div className={`export-result ${exportResult.ok ? 'ok' : 'fail'}`}>
                {exportResult.ok ? (
                  <>
                    <p className="result-title">导出成功</p>
                    <p>本次新渲染 {exportResult.renderedSegments} 段，复用缓存 {exportResult.reusedSegments} 段</p>
                    <p className="out-path">{exportResult.outputPath}</p>
                    {exportResult.note && <p className="warn-line">{exportResult.note}</p>}
                  </>
                ) : (
                  <p>导出失败：{exportResult.error}</p>
                )}
              </div>
            )}

            <div className="modal-btns">
              <button className="btn btn-secondary" disabled={exporting} onClick={() => useStore.getState().setExportOpen(false)}>关闭</button>
              {!exportResult?.ok ? (
                <button
                  className="btn btn-primary"
                  disabled={exporting || mainItems.length === 0}
                  onClick={async () => {
                    setExporting(true);
                    setExportResult(null);
                    try {
                      const r = await exportVideo(useStore.getState().doc());
                      setExportResult(r);
                    } catch (err) {
                      setExportResult({ ok: false, error: err instanceof Error ? err.message : String(err) });
                    } finally {
                      setExporting(false);
                    }
                  }}
                  data-testid="start-export"
                >
                  {exporting ? '正在导出…' : '开始导出'}
                </button>
              ) : (
                <>
                  {window.lingcutDesktop && (
                    <button className="btn btn-secondary" onClick={() => window.lingcutDesktop!.showInFolder(exportResult.outputPath!)}>
                      在文件夹中显示
                    </button>
                  )}
                  <button className="btn btn-primary" onClick={() => {
                    useStore.getState().setPreviewOverride({ url: exportResult.outputUrl!, label: exportResult.outputPath!.split(/[\\/]/).pop() || '导出成片' });
                    useStore.getState().setExportOpen(false);
                  }}>
                    <IconPlay size={13} />
                    预览成片
                  </button>
                </>
              )}
            </div>
            {exportResult?.ok && <p className="export-saved-hint"><IconCheck size={11} /> 已保存到 exports 目录</p>}
          </div>
        </div>
      )}
    </>
  );
}
