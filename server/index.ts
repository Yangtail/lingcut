import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { LibraryCategory, ProjectDoc } from '../shared/types';
import { computeWaveform, generateReversedClip, generateSample, probeMedia } from './ffmpeg';
import { DATA_ROOT, RESOURCE_DIR, THUMB_DIR } from './paths';
import {
  deleteCustomSkill, listEnabledSkills, listSkills, saveSkill, setSkillEnabled,
} from './skills';
import { readPreferences, writePreferences } from './preferences';
import {
  createLibraryPreset, deleteLibraryItem, importLibraryFiles, listLibrary, renameLibraryItem,
  resetBuiltinPresets, collectAssetToLibrary,
} from './library';
import {
  createDraft, deleteDraft, duplicateDraft, listDrafts, readDraftWithAssets, renameDraft, saveDraft,
} from './drafts';
import { runLocalAssistant, runOpenAIAssistant, type OpenAIConfig } from './assistant';
import { exportProject } from './export';
import { getAsrJob, startTranscription, type AsrModelSize } from './asr';
import { generateDemoTalk } from './demoTalk';
import { detectSilences, suggestAiCuts, writeSrtExport } from './roughcut';
import type { TranscriptSegment } from '../shared/types';

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.svg': 'image/svg+xml',
};

function streamFile(req: express.Request, res: express.Response, filePath: string) {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.status(404).end('File not found');
    return;
  }
  const total = stat.size;
  const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-cache');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m?.[1] ? parseInt(m[1], 10) : 0;
    let end = m?.[2] ? parseInt(m[2], 10) : total - 1;
    if (!m?.[1] && m?.[2]) {
      start = Math.max(0, total - parseInt(m[2], 10));
      end = total - 1;
    }
    if (Number.isNaN(start) || start >= total || end >= total || end < start) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', end - start + 1);
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.status(200);
    res.setHeader('Content-Length', total);
    fs.createReadStream(filePath).pipe(res);
  }
}

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.use((req, res, next) => {
    const host = (req.headers.host || '').split(':')[0].toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost') {
      res.status(403).end('Forbidden host');
      return;
    }
    next();
  });

  app.use('/thumbs', express.static(THUMB_DIR));
  app.use(express.static(path.join(RESOURCE_DIR, 'dist-web')));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // 偏好与 Skill 管理
  app.get('/api/preferences', (_req, res) => res.json(readPreferences()));
  app.patch('/api/preferences', (req, res) => {
    res.json(writePreferences(req.body ?? {}));
  });

  app.get('/api/skills', (_req, res) => {
    res.json({ skills: listEnabledSkills().map(({ name, description }) => ({ name, description })) });
  });
  app.get('/api/skills/manage', (_req, res) => res.json({ skills: listSkills() }));
  app.post('/api/skills/toggle', (req, res) => {
    res.json({ skills: setSkillEnabled(String(req.body?.name ?? ''), Boolean(req.body?.enabled)) });
  });
  app.post('/api/skills/save', (req, res) => {
    try {
      res.json({ skills: saveSkill(req.body ?? {}) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
  app.delete('/api/skills/:name', (req, res) => {
    try {
      res.json({ skills: deleteCustomSkill(req.params.name) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 草稿箱
  app.get('/api/drafts', (_req, res) => res.json({ drafts: listDrafts() }));
  app.post('/api/drafts', (req, res) => {
    res.json(createDraft(typeof req.body?.name === 'string' ? req.body.name : undefined));
  });
  app.get('/api/drafts/:id', async (req, res) => {
    const d = await readDraftWithAssets(req.params.id);
    if (!d) { res.status(404).json({ error: '草稿不存在或已损坏' }); return; }
    res.json(d);
  });
  app.put('/api/drafts/:id', (req, res) => {
    const doc = req.body?.doc as ProjectDoc | undefined;
    if (!doc || typeof doc !== 'object') { res.status(400).json({ error: '缺少 doc' }); return; }
    const meta = saveDraft(req.params.id, doc);
    if (!meta) { res.status(400).json({ error: '保存失败' }); return; }
    res.json({ meta });
  });
  app.patch('/api/drafts/:id', (req, res) => {
    const meta = renameDraft(req.params.id, String(req.body?.name ?? ''));
    if (!meta) { res.status(400).json({ error: '重命名失败' }); return; }
    res.json({ meta });
  });
  app.post('/api/drafts/:id/duplicate', (req, res) => {
    const d = duplicateDraft(req.params.id);
    if (!d) { res.status(404).json({ error: '草稿不存在' }); return; }
    res.json(d);
  });
  app.delete('/api/drafts/:id', (req, res) => {
    res.json({ ok: deleteDraft(req.params.id) });
  });

  // 个人素材中心（跨草稿）
  app.get('/api/library', (_req, res) => res.json({ items: listLibrary() }));
  app.post('/api/library/import', async (req, res) => {
    try {
      const paths = Array.isArray(req.body?.paths) ? req.body.paths.filter((p: unknown) => typeof p === 'string') : [];
      const category = String(req.body?.category ?? 'video') as LibraryCategory;
      const items = await importLibraryFiles(paths, category);
      res.json({ items });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
  app.post('/api/library/collect', async (req, res) => {
    try {
      const item = await collectAssetToLibrary(req.body?.asset, req.body?.category);
      res.json({ item });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
  app.post('/api/library/preset', (req, res) => {
    const item = createLibraryPreset(String(req.body?.name ?? ''), String(req.body?.category ?? 'text') as LibraryCategory, req.body?.preset ?? {});
    res.json({ item });
  });
  app.patch('/api/library/:id', (req, res) => {
    const item = renameLibraryItem(req.params.id, String(req.body?.name ?? ''));
    if (!item) { res.status(400).json({ error: '重命名失败' }); return; }
    res.json({ item });
  });
  app.delete('/api/library/:id', (req, res) => {
    res.json({ ok: deleteLibraryItem(req.params.id) });
  });
  app.post('/api/library/reset-builtin', (_req, res) => {
    res.json({ items: resetBuiltinPresets() });
  });
  app.get('/api/library/file', (req, res) => {
    const p = String(req.query.path || '');
    const libRoot = path.resolve(DATA_ROOT, 'library-files');
    if (!p || !path.resolve(p).startsWith(libRoot + path.sep)) {
      res.status(403).end('Forbidden');
      return;
    }
    streamFile(req, res, p);
  });

  // 媒体导入与预览流
  app.post('/api/media/import', async (req, res) => {
    const paths: unknown = req.body?.paths;
    if (!Array.isArray(paths) || !paths.length) {
      res.status(400).json({ error: '请提供文件路径 paths' });
      return;
    }
    const imported = [];
    const errors: string[] = [];
    for (const p of paths.slice(0, 50)) {
      if (typeof p !== 'string' || !p) continue;
      try {
        imported.push(await probeMedia(p));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
    res.json({ assets: imported, errors });
  });

  app.post('/api/media/sample', async (req, res) => {
    try {
      const asset = await generateSample(Number(req.body?.variant ?? 0));
      res.json({ asset });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/media/reverse', async (req, res) => {
    try {
      const { asset, srcIn, duration, speed } = req.body ?? {};
      if (!asset || typeof asset.path !== 'string') { res.status(400).json({ error: '缺少素材信息' }); return; }
      const reversed = await generateReversedClip(asset, Number(srcIn || 0), Number(duration || 0), Number(speed || 1));
      res.json({ asset: reversed });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/media/waveform', async (req, res) => {
    const p = String(req.query.path || '');
    const duration = Number(req.query.duration || 0);
    if (!p || !path.isAbsolute(p) || !fs.existsSync(p)) {
      res.status(404).json({ error: '文件不存在' });
      return;
    }
    try {
      const data = await computeWaveform(p, duration || 1);
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/media/stream', (req, res) => {
    const p = String(req.query.path || '');
    if (!p || !path.isAbsolute(p)) {
      res.status(400).end('Invalid path');
      return;
    }
    streamFile(req, res, p);
  });

  app.post('/api/chat', async (req, res) => {
    const { message, project, selectedIds, options, provider, modelConfig } = req.body as {
      message?: string;
      project?: ProjectDoc;
      selectedIds?: string[];
      options?: { magnetic: boolean; playhead: number };
      provider?: string;
      modelConfig?: OpenAIConfig;
    };
    if (!project || typeof message !== 'string') {
      res.status(400).json({ error: '缺少 message 或 project' });
      return;
    }
    const opts = options ?? { magnetic: false, playhead: 0 };
    try {
      if (provider === 'openai' && modelConfig?.baseUrl && modelConfig?.model) {
        const out = await runOpenAIAssistant(message, project, selectedIds ?? [], opts, modelConfig);
        res.json(out);
      } else {
        res.json(runLocalAssistant(message, project, selectedIds ?? [], opts));
      }
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/model/test', async (req, res) => {
    const cfg = req.body?.modelConfig as OpenAIConfig | undefined;
    if (!cfg?.baseUrl || !cfg?.model) {
      res.status(400).json({ ok: false, error: '请填写接口地址和模型名称' });
      return;
    }
    const base = cfg.baseUrl.trim().replace(/\/+$/, '');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const r = await fetch(`${base}/models`, {
        headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      const text = await r.text();
      if (!r.ok) {
        res.status(200).json({ ok: false, error: `HTTP ${r.status}：${text.slice(0, 200)}` });
        return;
      }
      let modelFound = true;
      try {
        const j = JSON.parse(text);
        if (Array.isArray(j.data) && j.data.length > 0) {
          modelFound = j.data.some((m: { id?: string }) => m.id === cfg.model || m.id?.includes(cfg.model));
        }
      } catch { /* 部分本地服务返回非标准列表 */ }
      res.json({ ok: true, modelFound, message: modelFound ? '连接成功，模型已就绪' : `接口连通，但模型列表里没找到「${cfg.model}」，请核对模型名` });
    } catch (err) {
      res.json({ ok: false, error: err instanceof Error ? `连接失败：${err.message}` : '连接失败' });
    }
  });

  app.post('/api/transcript/demo', async (req, res) => {
    try {
      const out = await generateDemoTalk(Boolean(req.body?.force));
      res.json(out);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/asr/transcribe', (req, res) => {
    try {
      const job = startTranscription(String(req.body?.path || ''), (req.body?.model === 'small' ? 'small' : 'base') as AsrModelSize);
      res.json({ jobId: job.id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/asr/job', (req, res) => {
    const job = getAsrJob(String(req.query.id || ''));
    if (!job) { res.status(404).json({ error: '识别任务不存在或已过期' }); return; }
    res.json(job);
  });

  app.post('/api/silence/detect', async (req, res) => {
    try {
      const silences = await detectSilences(String(req.body?.path || ''), Number(req.body?.minDuration || 0.8));
      res.json({ silences });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/roughcut/ai-suggest', async (req, res) => {
    try {
      const transcript = req.body?.transcript as TranscriptSegment[];
      if (!Array.isArray(transcript) || !transcript.length) {
        res.status(400).json({ error: '请先生成口播文稿' });
        return;
      }
      const suggestions = await suggestAiCuts(transcript, req.body?.modelConfig as OpenAIConfig, typeof req.body?.instruction === 'string' ? req.body.instruction : undefined);
      res.json({ suggestions });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/export/srt', (req, res) => {
    try {
      const content = String(req.body?.content || '');
      if (!content.trim() || content.length > 2_000_000) { res.status(400).json({ error: '字幕内容为空或过大' }); return; }
      const outputPath = writeSrtExport(String(req.body?.name || '粗剪字幕'), content);
      res.json({ ok: true, outputPath });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/export', async (req, res) => {
    try {
      const project = req.body?.project as ProjectDoc | undefined;
      if (!project) {
        res.status(400).json({ ok: false, error: '缺少工程数据' });
        return;
      }
      const result = await exportProject(project);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  return app;
}

export function startServer(port = 0): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve, reject) => {
    const server = createApp().listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const actual = typeof addr === 'object' && addr ? addr.port : port;
      resolve({ port: actual, close: () => server.close() });
    });
    server.on('error', reject);
  });
}

if (require.main === module) {
  const requested = Number(process.env.PORT || 0);
  startServer(requested).then(({ port }) => {
    console.log(`LINGCUT_PORT=${port}`);
  });
}
