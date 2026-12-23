import fs from 'node:fs';
import path from 'node:path';
import type { CutSuggestion, TranscriptSegment } from '../shared/types';
import { roundTime, uid } from '../shared/types';
import { FFMPEG, EXPORT_DIR } from './paths';
import { runProcess } from './ffmpeg';
import type { OpenAIConfig } from './assistant';

export async function detectSilences(assetPath: string, minDuration = 0.8): Promise<Array<{ start: number; end: number }>> {
  if (!assetPath || !path.isAbsolute(assetPath) || !fs.existsSync(assetPath)) return [];
  const d = Math.max(0.3, Math.min(10, Number(minDuration) || 0.8));
  const r = await runProcess(FFMPEG, [
    '-i', assetPath, '-vn', '-af', `silencedetect=noise=-38dB:d=${d}`, '-f', 'null', '-',
  ], { timeoutMs: 120000 });
  const text = r.stderr;
  const re = /silence_(start|end):\s*([0-9.]+)/g;
  const out: Array<{ start: number; end: number }> = [];
  let openStart: number | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const val = Number(m[2]);
    if (m[1] === 'start') {
      openStart = val;
    } else if (openStart !== null) {
      out.push({ start: roundTime(openStart), end: roundTime(Math.max(openStart, val)) });
      openStart = null;
    }
  }
  return out;
}

export async function suggestAiCuts(
  transcript: TranscriptSegment[],
  modelConfig: OpenAIConfig,
  instruction?: string,
): Promise<CutSuggestion[]> {
  if (!modelConfig?.baseUrl || !modelConfig?.model) {
    throw new Error('尚未配置大模型接口。请点击右上角模型按钮，填入你自己的 OpenAI 兼容接口（或本地 Ollama 地址）后再使用 AI 语义精简。');
  }
  const slice = transcript.slice(0, 450);
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const listText = slice.map((s, i) => `${i} (${fmt(s.start)}-${fmt(s.end)}) ${s.text}`).join('\n');

  const sysPrompt = [
    '你是一名专业口播视频粗剪师。你的任务是从文稿里挑出【明显跑题闲聊、纯口水无信息量、与相邻句意思重复】的句子。',
    '严格遵守：核心观点、案例、数字、开场问候与结尾引导不要删；拿不准的一律不删；不要改写任何句子。',
    '只输出 JSON 对象，格式：{"remove":[{"i":句子编号数字,"reason":"不超过18字的删减理由"}]}。如果没有建议删除的，返回 {"remove":[]}。',
  ].join('\n');
  const userPrompt = `请审阅下面这段口播文稿（格式：编号 (开始-结束) 内容）：\n${listText}${instruction ? `\n\n剪辑师的补充要求：${instruction}` : ''}`;

  const base = modelConfig.baseUrl.trim().replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    const resp = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(modelConfig.apiKey ? { Authorization: `Bearer ${modelConfig.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: modelConfig.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const t = await resp.text();
      throw new Error(`模型接口返回 HTTP ${resp.status}：${t.slice(0, 200)}`);
    }
    const data = await resp.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content ?? '';
    const s = content.indexOf('{');
    const e = content.lastIndexOf('}');
    if (s < 0 || e <= s) throw new Error('模型没有返回 JSON 格式结果，请重试或换用指令遵循更好的模型');
    const parsed = JSON.parse(content.slice(s, e + 1)) as { remove?: Array<{ i?: number; reason?: string }> };
    const out: CutSuggestion[] = [];
    const used = new Set<number>();
    for (const item of parsed.remove ?? []) {
      const idx = Number(item.i);
      if (!Number.isInteger(idx) || idx < 0 || idx >= slice.length || used.has(idx)) continue;
      used.add(idx);
      const seg = slice[idx];
      const reason = String(item.reason || 'AI 认为可精简').slice(0, 30);
      out.push({
        id: uid('sg'),
        kind: 'ai',
        label: `AI · ${reason}`,
        detail: seg.text,
        srcStart: seg.start,
        srcEnd: seg.end,
        selected: true,
      });
    }
    return out.sort((a, b) => a.srcStart - b.srcStart);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error('模型响应超时（90 秒），请稍后重试');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function writeSrtExport(name: string, content: string): string {
  const safeName = (name || '字幕').replace(/[\\/:*?"<>|]/g, '_').slice(0, 30) || '字幕';
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const filePath = path.join(EXPORT_DIR, `${safeName}-字幕-${stamp}.srt`);
  fs.writeFileSync(filePath, '﻿' + content, 'utf8');
  return filePath;
}
