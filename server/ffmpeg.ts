import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MediaAsset } from '../shared/types';
import { roundTime } from '../shared/types';
import { FFMPEG, FFPROBE, THUMB_DIR, WAVE_DIR, SAMPLE_DIR, REVERSE_DIR, shortHash } from './paths';

const atempoForReverse = (speed: number): string => {
  const s = Math.max(0.25, Math.min(4, speed));
  if (Math.abs(s - 1) < 1e-6) return 'anull';
  const parts: string[] = [];
  let rest = s;
  while (rest > 2.0 + 1e-6) { parts.push('atempo=2.0'); rest /= 2; }
  while (rest < 0.5 - 1e-6) { parts.push('atempo=0.5'); rest /= 0.5; }
  parts.push(`atempo=${rest.toFixed(4)}`);
  return parts.join(',');
};

export async function generateReversedClip(asset: MediaAsset, srcIn: number, duration: number, speed = 1): Promise<MediaAsset> {
  if (!fs.existsSync(asset.path)) throw new Error(`源素材不存在：${asset.path}`);
  const srcDur = roundTime(duration * speed);
  if (srcDur < 0.2) throw new Error('片段太短，无法倒放（至少需要 0.2 秒）');
  if (srcDur > 60) throw new Error('单次倒放片段源时长不能超过 60 秒（防止占满内存），请先切短后再倒放');

  const key = shortHash(`${asset.path}:${fs.statSync(asset.path).mtimeMs}:${srcIn}:${duration}:${speed}:v2`);
  const out = path.join(REVERSE_DIR, `rev_${key}.mp4`);
  if (!fs.existsSync(out)) {
    const start = Math.max(0, srcIn);
    const inputs = ['-y', '-ss', String(start), '-t', String(srcDur), '-i', asset.path];
    if (!asset.hasAudio) inputs.push('-f', 'lavfi', '-t', String(duration), '-i', 'anullsrc=r=48000:cl=stereo');
    const vFilter = `[0:v]trim=duration=${srcDur},reverse,setpts=N/(30*TB)/${speed},fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[v]`;
    const aFilter = asset.hasAudio
      ? `[0:a]atrim=duration=${srcDur},areverse,${atempoForReverse(speed)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a]`
      : `[1:a]atrim=0:${duration},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a]`;
    const args = [
      ...inputs,
      '-filter_complex', `${vFilter};${aFilter}`,
      '-map', '[v]', '-map', '[a]',
      '-t', String(duration), '-r', '30',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
      out,
    ];
    const r = await ffmpegOk(args);
    if (!r.ok) throw new Error(`倒放片段生成失败：${r.stderr.slice(-400)}`);
  }
  const probed = await probeMedia(out);
  return { ...probed, name: `${asset.name.replace(/\.[^.]+$/, '')}-倒放` };
}

export function runBinary(cmd: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, shell: false });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('音频波形提取超时'));
    }, 60000);
    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) resolve(Buffer.alloc(0));
      else resolve(Buffer.concat(chunks));
    });
  });
}

export interface WaveformData {
  duration: number;
  peaks: number[];
}

export async function computeWaveform(filePath: string, duration: number): Promise<WaveformData> {
  const key = shortHash(`${filePath}:${fs.statSync(filePath).mtimeMs}:wf1`);
  const cacheFile = path.join(WAVE_DIR, `${key}.json`);
  if (fs.existsSync(cacheFile)) {
    return JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as WaveformData;
  }
  const buf = await runBinary(FFMPEG, ['-v', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', '4000', '-f', 'f32le', 'pipe:1']);
  const sampleCount = Math.floor(buf.length / 4);
  const peaksCount = Math.max(64, Math.min(6000, Math.round(duration * 80)));
  const peaks: number[] = [];
  let globalMax = 0.001;
  const rawMax: number[] = [];
  for (let i = 0; i < peaksCount; i++) {
    const from = Math.floor((i * sampleCount) / peaksCount);
    const to = Math.min(sampleCount, Math.max(from + 1, Math.floor(((i + 1) * sampleCount) / peaksCount)));
    let maxAbs = 0;
    for (let j = from; j < to; j += 2) {
      const v = Math.abs(buf.readFloatLE(j * 4));
      if (v > maxAbs) maxAbs = v;
    }
    rawMax.push(maxAbs);
    if (maxAbs > globalMax) globalMax = maxAbs;
  }
  for (const m of rawMax) peaks.push(Math.round(Math.min(1, m / globalMax) * 100) / 100);
  const data: WaveformData = { duration, peaks };
  fs.writeFileSync(cacheFile, JSON.stringify(data), 'utf8');
  return data;
}

export function runProcess(
  cmd: string,
  args: string[],
  options: { cwd?: string; timeoutMs?: number } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: options.cwd,
      windowsHide: true,
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${path.basename(cmd)} 执行超时`));
    }, options.timeoutMs ?? 300000);

    child.stdout.on('data', (d) => {
      stdout += d.toString();
      if (stdout.length > 4_000_000) stdout = stdout.slice(-2_000_000);
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

export async function ffmpegOk(args: string[], cwd?: string): Promise<{ ok: boolean; stderr: string }> {
  const r = await runProcess(FFMPEG, args, { cwd, timeoutMs: 600000 });
  return { ok: r.code === 0, stderr: r.stderr };
}

const parseFps = (raw?: string): number => {
  if (!raw || !raw.includes('/')) return 30;
  const [a, b] = raw.split('/').map(Number);
  if (!a || !b) return 30;
  return Math.round((a / b) * 100) / 100;
};

export async function probeMedia(filePath: string): Promise<MediaAsset> {
  const stat = fs.statSync(filePath);
  const r = await runProcess(FFPROBE, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath,
  ]);
  if (r.code !== 0) {
    throw new Error(`无法解析媒体文件：${filePath}（${r.stderr.slice(-240)}）`);
  }
  const data = JSON.parse(r.stdout || '{}') as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number; avg_frame_rate?: string; duration?: string; disposition?: { attached_pic?: number } }>;
  };
  const streams = data.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  const duration =
    Number(data.format?.duration) ||
    Number(videoStream?.duration) ||
    Number(audioStream?.duration) ||
    0;
  const ext = path.extname(filePath).toLowerCase();
  const isImage = /\.(jpe?g|png|webp|gif|bmp)$/i.test(ext);
  const kind: MediaAsset['kind'] = isImage ? 'image' : videoStream ? 'video' : (audioStream || /\.(mp3|wav|m4a|aac|flac|ogg)$/.test(ext)) ? 'audio' : 'video';
  const finalDuration = isImage ? 5 : roundTime(duration);
  if (!isImage && !duration) throw new Error('媒体时长为 0，无法导入');
  const id = `asset_${shortHash(filePath)}`;

  let thumbUrl: string | undefined;
  if (kind !== 'audio') {
    fs.mkdirSync(THUMB_DIR, { recursive: true });
    const thumbFile = path.join(THUMB_DIR, `${id}_${Math.floor(stat.mtimeMs)}.jpg`);
    if (!fs.existsSync(thumbFile)) {
      await ffmpegOk([
        '-y', '-ss', String(Math.min(0.5, Math.max(0, duration / 4))), '-i', filePath,
        '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '4', thumbFile,
      ]);
    }
    if (fs.existsSync(thumbFile)) thumbUrl = `/thumbs/${path.basename(thumbFile)}`;
  }

  return {
    id,
    name: path.basename(filePath),
    path: filePath,
    duration: finalDuration,
    width: videoStream?.width ?? 0,
    height: videoStream?.height ?? 0,
    fps: parseFps(videoStream?.avg_frame_rate),
    hasAudio: Boolean(audioStream),
    kind,
    thumbUrl,
  };
}

export async function generateSample(variant: number): Promise<MediaAsset> {
  const isSecond = variant % 2 === 1;
  const fileName = isSecond ? 'sample-bars-12s.mp4' : 'sample-testsrc-16s.mp4';
  const out = path.join(SAMPLE_DIR, fileName);
  if (!fs.existsSync(out)) {
    const vFilter = isSecond ? 'smptehdbars=size=1280x720:rate=30:duration=12' : 'testsrc2=size=1280x720:rate=30:duration=16';
    const freq = isSecond ? 880 : 523;
    const r = await ffmpegOk([
      '-y',
      '-f', 'lavfi', '-i', vFilter,
      '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=48000:duration=${isSecond ? 12 : 16}`,
      '-filter_complex',
      isSecond
        ? '[1:a]tremolo=f=4:d=0.9,volume=0.4[a]'
        : '[1:a]tremolo=f=2:d=0.7,volume=0.35[a]',
      '-map', '0:v', '-map', '[a]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-shortest', out,
    ]);
    if (!r.ok) throw new Error(`生成示例素材失败：${r.stderr.slice(-300)}`);
  }
  return probeMedia(out);
}
