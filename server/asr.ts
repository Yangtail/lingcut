import fs from 'node:fs';
import path from 'node:path';
import { Converter } from 'opencc-js';
import type { TranscriptSegment } from '../shared/types';
import { roundTime, uid } from '../shared/types';
import { snapSegmentsToSilences } from '../shared/transcript';
import { FFMPEG, CACHE_DIR, RESOURCE_DIR } from './paths';
import { runProcess } from './ffmpeg';
import { detectSilences } from './roughcut';

export type AsrModelSize = 'base' | 'small';

export interface AsrJob {
  id: string;
  state: 'loading-model' | 'extracting-audio' | 'transcribing' | 'done' | 'error';
  progress: number | null;
  message: string;
  segments?: TranscriptSegment[];
  error?: string;
  createdAt: number;
}

const jobs = new Map<string, AsrJob>();
const MODEL_IDS: Record<AsrModelSize, string> = {
  base: 'onnx-community/whisper-base',
  small: 'onnx-community/whisper-small',
};
const pipelines = new Map<AsrModelSize, Promise<unknown>>();
const toSimplified = Converter({ from: 't', to: 'cn' });

function normalizeChinesePunctuation(s: string): string {
  return toSimplified(s)
    .replace(/([\u4e00-\u9fa5]),\s*/g, '$1，')
    .replace(/([\u4e00-\u9fa5])\?/g, '$1？')
    .replace(/([\u4e00-\u9fa5])!/g, '$1！')
    .replace(/\s+/g, ' ')
    .replace(/([\u4e00-\u9fa5]) ([\u4e00-\u9fa5])/g, '$1，$2')
    .trim();
}

const HALLUCINATIONS = /^(谢谢观看|感谢观看|感谢收看|谢谢收看|请订阅我的频道|拜拜|字幕由.*制作|请不吝点赞.*)$/;

function listFilesRec(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFilesRec(path.join(dir, e.name), rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

function getPipeline(size: AsrModelSize, onProgress: (pct: number, text: string) => void): Promise<unknown> {
  const existing = pipelines.get(size);
  if (existing) return existing;
  const p = (async () => {
    const { pipeline, env } = await import('@huggingface/transformers');
    env.remoteHost = 'https://hf-mirror.com/';
    env.cacheDir = path.join(CACHE_DIR, 'models');
    env.allowRemoteModels = true;
    env.allowLocalModels = true;
    // 内置标准模型离线种子：目标缺失或大小不一致（如之前下载中断的半截文件）时覆盖为内置完整文件
    const bundledDir = path.join(RESOURCE_DIR, 'vendor', 'models', MODEL_IDS[size]);
    if (fs.existsSync(bundledDir)) {
      const dstDir = path.join(env.cacheDir, MODEL_IDS[size]);
      for (const rel of listFilesRec(bundledDir)) {
        const srcFile = path.join(bundledDir, rel);
        const dstFile = path.join(dstDir, rel);
        try {
          if (!fs.existsSync(dstFile) || fs.statSync(dstFile).size !== fs.statSync(srcFile).size) {
            fs.mkdirSync(path.dirname(dstFile), { recursive: true });
            fs.copyFileSync(srcFile, dstFile);
          }
        } catch { /* 单个文件拷贝失败不阻断后续加载 */ }
      }
    }
    const fileProgress = new Map<string, { loaded: number; total: number }>();
    const instance = await (pipeline as unknown as (task: string, model: string, opts: unknown) => Promise<unknown>)(
      'automatic-speech-recognition',
      MODEL_IDS[size],
      {
        device: 'cpu',
        dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
        progress_callback: (info: { status?: string; file?: string; loaded?: number; total?: number; progress?: number }) => {
          if (info.status === 'progress' && info.file) {
            fileProgress.set(info.file, { loaded: info.loaded ?? 0, total: info.total ?? 1 });
            let loaded = 0;
            let total = 0;
            for (const v of fileProgress.values()) { loaded += v.loaded; total += v.total; }
            const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
            onProgress(pct, `正在下载识别模型… ${pct}%`);
          } else if (info.status === 'done' || info.status === 'ready') {
            onProgress(100, '模型加载完成，准备识别…');
          }
        },
      },
    );
    return instance;
  })();
  pipelines.set(size, p);
  p.catch(() => pipelines.delete(size));
  return p;
}

export function getAsrJob(id: string): AsrJob | undefined {
  return jobs.get(id);
}

export function startTranscription(assetPath: string, modelSize: AsrModelSize = 'base'): AsrJob {
  if (!assetPath || !path.isAbsolute(assetPath) || !fs.existsSync(assetPath)) {
    throw new Error('找不到要识别的素材文件，请先导入视频');
  }
  const size: AsrModelSize = modelSize === 'small' ? 'small' : 'base';
  const job: AsrJob = {
    id: uid('asr'),
    state: 'loading-model',
    progress: 0,
    message: '正在准备识别模型…',
    createdAt: Date.now(),
  };
  jobs.set(job.id, job);
  if (jobs.size > 40) {
    const oldest = Array.from(jobs.values()).sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldest) jobs.delete(oldest.id);
  }

  const workDir = path.join(CACHE_DIR, 'asr');
  fs.mkdirSync(workDir, { recursive: true });

  void (async () => {
    try {
      const asr = await getPipeline(size, (pct, text) => {
        job.progress = pct;
        job.message = text;
      }) as (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string; chunks?: Array<{ timestamp: [number, number | null]; text: string }> }>;

      job.state = 'extracting-audio';
      job.progress = null;
      job.message = '正在提取音频（16kHz 单声道）…';
      const pcmFile = path.join(workDir, `${job.id}.f32`);
      const r = await runProcess(FFMPEG, [
        '-y', '-i', assetPath, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', pcmFile,
      ], { timeoutMs: 300000 });
      if (r.code !== 0 || !fs.existsSync(pcmFile)) {
        throw new Error(`音频提取失败：${r.stderr.slice(-240)}`);
      }
      const raw = fs.readFileSync(pcmFile);
      fs.unlinkSync(pcmFile);
      const audio = new Float32Array(new Uint8Array(raw).buffer);

      job.state = 'transcribing';
      job.message = '正在分析静音边界，准备分段识别…';
      const audioDuration = audio.length / 16000;
      const silences = await detectSilences(assetPath, 0.22);
      const windows: Array<[number, number]> = [];
      const cuts: number[] = [0];
      for (const s of silences) {
        const mid = (s.start + s.end) / 2;
        const prev = cuts[cuts.length - 1];
        if (mid - prev >= 8 && mid - prev <= 22) cuts.push(mid);
      }
      if (audioDuration - cuts[cuts.length - 1] < 4 && cuts.length > 1) cuts.pop();
      cuts.push(audioDuration);
      for (let i = 0; i < cuts.length - 1; i++) {
        const s = cuts[i];
        const e = cuts[i + 1];
        if (e - s > 24) {
          for (let x = s; x < e - 1; x += 20) windows.push([x, Math.min(e, x + 20)]);
        } else if (e - s > 0.5) {
          windows.push([s, e]);
        }
      }

      const rawSegments: TranscriptSegment[] = [];
      for (let wi = 0; wi < windows.length; wi++) {
        const [ws, we] = windows[wi];
        job.progress = Math.round((wi / Math.max(1, windows.length)) * 95);
        job.message = `正在识别第 ${wi + 1}/${windows.length} 段语音…`;
        const slice = audio.subarray(Math.floor(ws * 16000), Math.floor(we * 16000));
        const out = await asr(slice, {
          language: 'zh',
          task: 'transcribe',
          return_timestamps: true,
        });
        for (const c of out.chunks ?? []) {
          const [s, e] = c.timestamp ?? [0, null];
          const text = normalizeChinesePunctuation(c.text);
          const plain = text.replace(/[\s，。！？、,.!?]/g, '');
          if (!plain || !text) continue;
          if (HALLUCINATIONS.test(plain)) continue;
          const start = Math.max(0, roundTime(ws + Number(s ?? 0)));
          const end = roundTime(Math.min(we, ws + (e !== null && e !== undefined && Number(e) > Number(s ?? 0) ? Number(e) : Number(s ?? 0) + 1)));
          rawSegments.push({ id: uid('seg'), text, start, end });
        }
      }
      const deduped = rawSegments.filter((seg, i) => {
        if (i === 0) return true;
        const prev = rawSegments[i - 1];
        return !(seg.text === prev.text && Math.abs(seg.start - prev.start) < 2);
      });
      job.segments = snapSegmentsToSilences(deduped, silences).sort((a, b) => a.start - b.start);
      job.state = 'done';
      job.progress = 100;
      job.message = `识别完成，共 ${job.segments.length} 句`;
    } catch (err) {
      job.state = 'error';
      job.error = err instanceof Error ? err.message : String(err);
      job.message = `语音识别失败：${job.error}`;
    }
  })();

  return job;
}
