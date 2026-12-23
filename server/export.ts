import fs from 'node:fs';
import path from 'node:path';
import type { ClipItem, ProjectDoc } from '../shared/types';
import { endOf, getMainTrackId, itemsOnTrack, roundTime, timelineDuration } from '../shared/types';
import { captionFontSizeCanvas, computeLayerGeometry, resolveTransform } from '../shared/transform';
import { ffmpegOk } from './ffmpeg';
import { CACHE_DIR, EXPORT_DIR, JOBS_DIR, SEGMENT_DIR, shortHash } from './paths';
import { resolveFfmpegInputPath } from './svgRaster';

export interface ExportResult {
  ok: boolean;
  outputPath?: string;
  outputUrl?: string;
  duration?: number;
  reusedSegments?: number;
  renderedSegments?: number;
  note?: string;
  error?: string;
}

const atempoChain = (speed: number): string => {
  const s0 = Math.max(0.25, Math.min(4, speed));
  if (Math.abs(s0 - 1) < 1e-6) return 'anull';
  const parts: string[] = [];
  let s = s0;
  while (s > 2.0 + 1e-6) { parts.push('atempo=2.0'); s /= 2; }
  while (s < 0.5 - 1e-6) { parts.push('atempo=0.5'); s /= 0.5; }
  parts.push(`atempo=${s.toFixed(4)}`);
  return parts.join(',');
};

const effectFilter = (effect?: string): string => {
  if (effect === 'grayscale') return 'hue=s=0,';
  if (effect === 'warm') return 'colorbalance=rm=0.06:gm=0.02:bm=-0.06,';
  if (effect === 'cool') return 'colorbalance=rm=-0.05:bm=0.07,';
  return '';
};

const cropFilter = (item: ClipItem): string => {
  const c = item.crop;
  if (!c || (c.l <= 0.001 && c.t <= 0.001 && c.r <= 0.001 && c.b <= 0.001)) return '';
  return `crop=iw*${(1 - c.l - c.r).toFixed(4)}:ih*${(1 - c.t - c.b).toFixed(4)}:iw*${c.l.toFixed(4)}:ih*${c.t.toFixed(4)},`;
};

const evenDim = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

function ensureFontInJob(jobDir: string): string | null {
  const candidates = [
    'C:\\Windows\\Fonts\\msyh.ttc',
    'C:\\Windows\\Fonts\\simhei.ttf',
  ];
  const sysFont = candidates.find((p) => fs.existsSync(p));
  if (!sysFont) return null;
  const cacheDir = path.join(CACHE_DIR, 'fonts');
  fs.mkdirSync(cacheDir, { recursive: true });
  const cached = path.join(cacheDir, path.basename(sysFont));
  if (!fs.existsSync(cached)) {
    try { fs.copyFileSync(sysFont, cached); } catch { /* 直接引用原文件 */ }
  }
  const fontFile = fs.existsSync(cached) ? cached : sysFont;
  const target = path.join(jobDir, 'font' + path.extname(fontFile));
  try { fs.linkSync(fontFile, target); } catch {
    try { fs.copyFileSync(fontFile, target); } catch { return fontFile.replace(/\\/g, '/').replace(':', '\\:'); }
  }
  return 'font' + path.extname(fontFile);
}

export async function exportProject(project: ProjectDoc): Promise<ExportResult> {
  const mainTrackId = getMainTrackId(project);
  if (!mainTrackId) return { ok: false, error: '没有找到主视频轨（至少保留一条视频轨作为导出主轨）。' };
  const mainItems = itemsOnTrack(project, mainTrackId);
  if (!mainItems.length) return { ok: false, error: '主视频轨上还没有片段。请先把素材放到主轨再导出成片（可先把素材拖到主轨，或点「追加到轨道」）。' };

  const W = project.width || 1280;
  const H = project.height || 720;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  // 清理历史遗留的导出临时目录（超过 10 分钟视为残留），避免长期占用磁盘
  try {
    for (const entry of fs.readdirSync(JOBS_DIR)) {
      const p = path.join(JOBS_DIR, entry);
      try {
        if (Date.now() - fs.statSync(p).mtimeMs > 10 * 60 * 1000) fs.rmSync(p, { recursive: true, force: true });
      } catch { /* 忽略单个目录清理失败 */ }
    }
  } catch { /* 忽略清理异常 */ }

  const jobDir = path.join(JOBS_DIR, `job-${Date.now()}`);
  fs.mkdirSync(jobDir, { recursive: true });

  const units: Array<{
    kind: 'clip' | 'gap'; duration: number; srcIn: number; speed: number;
    item?: ClipItem; assetPath?: string; hasAudio?: boolean; isImage?: boolean; isFreeze?: boolean;
    muted?: boolean; label: string;
  }> = [];
  let cursor = 0;
  const mainMuted = Boolean(project.tracks[mainTrackId]?.muted);
  for (const item of mainItems) {
    if (item.start > cursor + 0.05) {
      units.push({ kind: 'gap', duration: roundTime(item.start - cursor), srcIn: 0, speed: 1, label: '黑场空隙' });
    }
    const asset = project.assets.find((a) => a.id === item.assetId);
    units.push({
      kind: 'clip', duration: item.duration, srcIn: item.srcIn, speed: item.speed, item,
      assetPath: asset?.path ? resolveFfmpegInputPath(asset.path) : undefined, hasAudio: asset?.hasAudio, isImage: asset?.kind === 'image',
      isFreeze: item.speed === 0 || Boolean(item.freeze),
      muted: mainMuted || item.speed === 0, label: item.name,
    });
    cursor = Math.max(cursor, endOf(item));
  }

  const segmentFiles: string[] = [];
  let reusedSegments = 0;
  let renderedSegments = 0;

  for (const unit of units) {
    if (unit.kind === 'clip' && !unit.assetPath) return { ok: false, error: `片段「${unit.label}」找不到对应的源素材文件。` };
    if (unit.kind === 'clip' && unit.assetPath && !fs.existsSync(unit.assetPath)) return { ok: false, error: `源文件不存在：${unit.assetPath}` };

    const g = unit.item ? computeLayerGeometry(project, unit.item) : null;
    const cacheKey = shortHash(
      unit.kind === 'gap'
        ? `gap:${unit.duration}:${W}x${H}`
        : `clipv3:${unit.assetPath}:${unit.srcIn}:${unit.duration}:${unit.speed}:${JSON.stringify(unit.item?.crop ?? {})}:${g?.width.toFixed(1)}x${g?.height.toFixed(1)}:${g?.left.toFixed(1)}:${g?.top.toFixed(1)}:${unit.isFreeze ? 'f' : ''}:${unit.muted ? 1 : 0}:${unit.item?.effect ?? ''}:${unit.item?.transitionIn?.type ?? ''}:${W}x${H}`,
    );
    fs.mkdirSync(SEGMENT_DIR, { recursive: true });
    const cached = path.join(SEGMENT_DIR, `${cacheKey}.mp4`);
    const localTarget = path.join(jobDir, `seg_${segmentFiles.length}.mp4`);

    if (fs.existsSync(cached)) {
      fs.copyFileSync(cached, localTarget);
      reusedSegments++;
    } else {
      let args: string[];
      if (unit.kind === 'gap') {
        args = [
          '-y', '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=30:d=${unit.duration}`,
          '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
          '-map', '0:v', '-map', '1:a', '-t', String(unit.duration),
          '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-g', '30', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', localTarget,
        ];
      } else {
        const outW = evenDim(g!.width);
        const outH = evenDim(g!.height);
        const padL = Math.round(g!.left);
        const padT = Math.round(g!.top);
        const eff = effectFilter(unit.item?.effect);
        const fade = unit.item?.transitionIn?.type === 'fadein' && unit.item.transitionIn.duration > 0
          ? `fade=t=in:st=0:d=${Math.min(unit.item.transitionIn.duration, unit.duration)},` : '';
        const cf = cropFilter(unit.item!);
        const tail = `scale=${outW}:${outH},setsar=1,${eff}${fade}pad=${W}:${H}:${padL}:${padT}:color=black,format=yuv420p`;

        let vChain = '';
        if (unit.isFreeze) {
          vChain = `[0:v]trim=start=${unit.srcIn}:duration=0.05,setpts=PTS-STARTPTS,fps=30,tpad=stop_mode=clone:stop_duration=${unit.duration},${cf}${tail}[v]`;
        } else if (unit.isImage) {
          vChain = `[0:v]fps=30,${cf}${tail}[v]`;
        } else {
          const srcOut = roundTime(unit.srcIn + unit.duration * (unit.speed || 1));
          vChain = `[0:v]trim=start=${unit.srcIn}:end=${srcOut},setpts=(PTS-STARTPTS)/${unit.speed || 1},fps=30,${cf}${tail}[v]`;
        }

        const useAudio = Boolean(unit.hasAudio && !unit.muted && !unit.isFreeze && !unit.isImage);
        const audioChain = useAudio
          ? `[0:a]atrim=start=${unit.srcIn}:end=${roundTime(unit.srcIn + unit.duration * unit.speed)},asetpts=PTS-STARTPTS,${atempoChain(unit.speed || 1)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a]`
          : `[1:a]atrim=0:${unit.duration},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a]`;

        args = ['-y'];
        if (unit.isImage) args.push('-loop', '1', '-framerate', '30', '-t', String(unit.duration));
        args.push('-i', unit.assetPath!);
        if (!useAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
        args.push(
          '-filter_complex', `${vChain};${audioChain}`,
          '-map', '[v]', '-map', '[a]', '-t', String(unit.duration),
          '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-g', '30', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', localTarget,
        );
      }
      const res = await ffmpegOk(args);
      if (!res.ok) return { ok: false, error: `渲染片段「${unit.label}」失败：\n${res.stderr.slice(-450)}` };
      fs.copyFileSync(localTarget, cached);
      renderedSegments++;
    }
    segmentFiles.push(localTarget);
  }

  fs.writeFileSync(
    path.join(jobDir, 'concat.txt'),
    segmentFiles.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'),
    'utf8',
  );
  const concatRun = await ffmpegOk(['-y', '-f', 'concat', '-safe', '0', '-i', 'concat.txt', '-c', 'copy', 'joined.mp4'], jobDir);
  if (!concatRun.ok) return { ok: false, error: `拼接片段失败：${concatRun.stderr.slice(-400)}` };

  const overlays: ClipItem[] = [];
  for (const tid of project.trackOrder) {
    const tr = project.tracks[tid];
    if (!tr || tr.hidden || tid === mainTrackId || tr.kind !== 'video') continue;
    overlays.push(...itemsOnTrack(project, tid));
  }
  const captions = project.items
    .filter((it) => it.kind === 'caption' && !project.tracks[it.track]?.hidden)
    .sort((a, b) => a.start - b.start);

  const safeName = (project.name || 'export').replace(/[\\/:*?"<>|]/g, '_').slice(0, 30);
  const finalPath = path.join(EXPORT_DIR, `${safeName || 'export'}-${stamp}.mp4`);
  let note: string | undefined;

  if (!overlays.length && !captions.length) {
    fs.copyFileSync(path.join(jobDir, 'joined.mp4'), finalPath);
  } else {
    const args: string[] = ['-y', '-i', 'joined.mp4'];
    const parts: string[] = [];
    let prevLabel = '0:v';

    overlays.forEach((item, idx) => {
      const asset = project.assets.find((a) => a.id === item.assetId);
      if (!asset || !fs.existsSync(asset.path)) return;
      const inPath = resolveFfmpegInputPath(asset.path);
      const inputIndex = idx + 1;
      const isImg = asset.kind === 'image';
      if (isImg) args.push('-loop', '1', '-framerate', '30', '-i', inPath);
      else args.push('-i', inPath);

      const g = computeLayerGeometry(project, item);
      const outW = Math.max(2, Math.round(g.width));
      const outH = Math.max(2, Math.round(g.height));
      const left = Math.round(g.left);
      const top = Math.round(g.top);
      const eff = effectFilter(item.effect);
      const cf = cropFilter(item);
      const start = item.start;
      const end = roundTime(item.start + item.duration);

      let srcFilter = '';
      if (isImg) {
        srcFilter = `[${inputIndex}:v]fps=30,${cf}${eff}scale=${outW}:${outH},setsar=1,setpts=PTS-STARTPTS+${start}/TB[ov${idx}]`;
      } else if (item.speed === 0) {
        srcFilter = `[${inputIndex}:v]trim=start=${item.srcIn}:duration=0.05,setpts=PTS-STARTPTS,fps=30,tpad=stop_mode=clone:stop_duration=${item.duration},${cf}${eff}scale=${outW}:${outH},setsar=1,setpts=PTS-STARTPTS+${start}/TB[ov${idx}]`;
      } else {
        const srcOut = roundTime(item.srcIn + item.duration * (item.speed || 1));
        srcFilter = `[${inputIndex}:v]trim=start=${item.srcIn}:end=${srcOut},setpts=(PTS-STARTPTS)/${item.speed || 1},fps=30,${cf}${eff}scale=${outW}:${outH},setsar=1,setpts=PTS+${start}/TB[ov${idx}]`;
      }
      parts.push(srcFilter);
      parts.push(`[${prevLabel}][ov${idx}]overlay=${left}:${top}:enable='between(t,${start},${end})':eof_action=pass[o${idx}]`);
      prevLabel = `o${idx}`;
    });

    const fontName = captions.length ? ensureFontInJob(jobDir) : null;
    captions.forEach((cap, i) => {
      const t = resolveTransform(project, cap);
      const fsPx = captionFontSizeCanvas(cap);
      const text = (cap.text || cap.name).replace(/[\r\n]+/g, ' ').trim() || ' ';
      const textFile = `cap_${i}.txt`;
      fs.writeFileSync(path.join(jobDir, textFile), text, 'utf8');
      const colorMatch = cap.textColor && /^#[0-9a-fA-F]{6}$/.test(cap.textColor) ? `0x${cap.textColor.slice(1).toUpperCase()}` : 'white';
      const start = cap.start;
      const end = roundTime(cap.start + Math.max(0.2, cap.duration));
      const cx = Math.round(t.x);
      const cy = Math.round(t.y);
      if (fontName) {
        parts.push(
          `[${prevLabel}]drawtext=fontfile=${fontName}:textfile=${textFile}:fontsize=${fsPx}:fontcolor=${colorMatch}:bordercolor=black:borderw=2:x=${cx}-text_w/2:y=${cy}-text_h/2:enable='between(t,${start},${end})'[c${i}]`,
        );
      } else {
        parts.push(`[${prevLabel}]null[c${i}]`);
      }
      prevLabel = `c${i}`;
    });

    if (!fontName && captions.length) {
      note = '已导出叠加画面，但未找到系统中文字体（微软雅黑），字幕未烧录。';
    }

    args.push(
      '-filter_complex', parts.join(';'),
      '-map', `[${prevLabel}]`, '-map', '0:a?',
      '-t', String(Math.max(0.2, timelineDuration(project))),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p',
      '-c:a', 'copy', finalPath,
    );
    const comp = await ffmpegOk(args, jobDir);
    if (!comp.ok) {
      fs.copyFileSync(path.join(jobDir, 'joined.mp4'), finalPath);
      note = `叠加/字幕合成未完成，已导出主轨基础版（${comp.stderr.slice(-200)}）`;
    }
  }

  try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch { /* 临时目录清理失败不影响导出结果 */ }

  return {
    ok: true,
    outputPath: finalPath,
    outputUrl: `/api/media/stream?path=${encodeURIComponent(finalPath)}`,
    duration: timelineDuration(project),
    reusedSegments,
    renderedSegments,
    note,
  };
}
