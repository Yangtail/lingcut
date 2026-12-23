import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { MediaAsset, TranscriptSegment } from '../shared/types';
import { roundTime, uid } from '../shared/types';
import { FFMPEG, SAMPLE_DIR } from './paths';
import { ffmpegOk, probeMedia, runProcess } from './ffmpeg';

interface DemoLine { text: string; pause: number }

const DEMO_VERSION = 'talk-v2';

const DEMO_LINES: DemoLine[] = [
  { text: '大家好，欢迎回到这期视频，今天我们聊一个特别实在的话题。', pause: 0.5 },
  { text: '呃，就是，为什么很多人拍了几十条视频，播放量还是只有几百？', pause: 1.8 },
  { text: '那个，其实问题往往不出在剪辑，而是出在最开始的定位上。', pause: 0.4 },
  { text: '你首先要想清楚一件事，你的视频到底是拍给谁看的。', pause: 2.2 },
  { text: '然后，然后很多新手朋友最容易犯的错，就是一上来就想讨好所有人。', pause: 0.5 },
  { text: '很多新手朋友最容易犯的错，就是一上来就想讨好所有人。', pause: 1.6 },
  { text: '你既要讲给宝妈听，又想讲给大学生听，最后谁听完都觉得跟自己没关系。', pause: 0.5 },
  { text: '对了，说到这儿我先喝口水，今天中午点的外卖还挺辣的。', pause: 2.6 },
  { text: '嗯，我们回到正题，定位说白了就是一句话，帮谁解决什么具体问题。', pause: 1.9 },
  { text: '比如同样是教做饭，你可以专门教上班族十分钟做一顿晚饭，这就是很清楚的定位。', pause: 0.4 },
  { text: '那个，一旦人群和问题足够具体，你选题的时候就不会每天抓瞎了。', pause: 1.5 },
  { text: '你也不用天天追着热点跑，因为关注你的人知道，在你这里能稳定拿到什么价值。', pause: 0.3 },
  { text: '今天的内容差不多就是这些，如果觉得有用，记得收藏起来多看两遍。', pause: 0.2 },
];

function wavInfo(file: string): { duration: number; byteRate: number; sampleRate: number; channels: number; bits: number } {
  const b = fs.readFileSync(file);
  let off = 12;
  let byteRate = 22050 * 2;
  let sampleRate = 22050;
  let channels = 1;
  let bits = 16;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      channels = b.readUInt16LE(off + 10);
      sampleRate = b.readUInt32LE(off + 12);
      byteRate = b.readUInt32LE(off + 16);
      bits = b.readUInt16LE(off + 22);
    }
    if (id === 'data') {
      return { duration: size / byteRate, byteRate, sampleRate, channels, bits };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error(`无法读取 WAV 头：${file}`);
}

function wrapCaption(text: string): string {
  if (text.length <= 20) return text;
  const mid = Math.floor(text.length / 2);
  let best = mid;
  for (let d = 0; d < 8; d++) {
    for (const pos of [mid - d, mid + d]) {
      if (pos > 0 && pos < text.length && '，。？！、'.includes(text[pos])) { best = pos + 1; break; }
    }
    if (best !== mid) break;
  }
  return `${text.slice(0, best)}\n${text.slice(best)}`;
}

export async function generateDemoTalk(force = false): Promise<{ asset: MediaAsset; transcript: TranscriptSegment[] }> {
  const outMp4 = path.join(SAMPLE_DIR, `demo-${DEMO_VERSION}.mp4`);
  const metaJson = path.join(SAMPLE_DIR, `demo-${DEMO_VERSION}.json`);
  if (!force && fs.existsSync(outMp4) && fs.existsSync(metaJson)) {
    const saved = JSON.parse(fs.readFileSync(metaJson, 'utf8')) as { transcript: TranscriptSegment[] };
    const probed = await probeMedia(outMp4);
    return { asset: { ...probed, name: '示例素材.mp4' }, transcript: saved.transcript };
  }

  const workDir = path.join(SAMPLE_DIR, `demo-work-${Date.now()}`);
  fs.mkdirSync(workDir, { recursive: true });
  fs.writeFileSync(path.join(workDir, 'lines.json'), JSON.stringify(DEMO_LINES), 'utf8');

  // PowerShell 脚本保持纯 ASCII，文本通过 UTF-8 JSON 读取，避免 Windows 中文编码问题
  const ps1 = `
param([string]$Dir)
Add-Type -AssemblyName System.Speech
$json = [System.IO.File]::ReadAllText((Join-Path $Dir 'lines.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
try { $s.SelectVoice('Microsoft Huihui Desktop') } catch { }
$s.Rate = 0
$i = 0
foreach ($l in $json) {
  $f = Join-Path $Dir ('line_' + $i + '.wav')
  $s.SetOutputToWaveFile($f)
  $s.Speak([string]$l.text)
  $i++
}
$s.Dispose()
`;
  const ps1Path = path.join(workDir, 'tts.ps1');
  fs.writeFileSync(ps1Path, ps1, 'ascii');
  try {
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1Path, '-Dir', workDir], { timeout: 120000, windowsHide: true });
  } catch (err) {
    throw new Error(`系统中文语音合成失败（需要 Windows 自带 TTS）：${err instanceof Error ? err.message : String(err)}`);
  }

  const transcript: TranscriptSegment[] = [];
  const concatLines: string[] = [];
  let cursor = 0;

  for (let i = 0; i < DEMO_LINES.length; i++) {
    const rawWav = path.join(workDir, `line_${i}.wav`);
    if (!fs.existsSync(rawWav)) throw new Error(`第 ${i + 1} 句语音未生成`);
    const normWav = path.join(workDir, `norm_${i}.wav`);
    const r = await runProcess(FFMPEG, ['-y', '-i', rawWav, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', normWav]);
    if (r.code !== 0) throw new Error(`语音格式转换失败：${r.stderr.slice(-200)}`);
    const dur = wavInfo(normWav).duration;
    concatLines.push(`file 'norm_${i}.wav'`);
    transcript.push({ id: uid('seg'), text: DEMO_LINES[i].text, start: roundTime(cursor), end: roundTime(cursor + dur) });
    cursor += dur;

    if (DEMO_LINES[i].pause > 0) {
      const silName = `sil_${i}.wav`;
      const sr = await runProcess(FFMPEG, [
        '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(DEMO_LINES[i].pause),
        '-c:a', 'pcm_s16le', path.join(workDir, silName),
      ]);
      if (sr.code !== 0) throw new Error('静音片段生成失败');
      concatLines.push(`file '${silName}'`);
      cursor += DEMO_LINES[i].pause;
    }
  }

  const fullWav = path.join(workDir, 'voice.wav');
  fs.writeFileSync(path.join(workDir, 'concat.txt'), concatLines.join('\n'), 'utf8');
  const joinRun = await runProcess(FFMPEG, ['-y', '-f', 'concat', '-safe', '0', '-i', 'concat.txt', '-c', 'copy', fullWav], { cwd: workDir });
  if (joinRun.code !== 0) throw new Error(`语音拼接失败：${joinRun.stderr.slice(-200)}`);

  // 准备中文字体（硬链接到工作目录，避免 drawtext 路径转义问题）
  const sysFont = ['C:\\Windows\\Fonts\\msyh.ttc', 'C:\\Windows\\Fonts\\simhei.ttf'].find((p) => fs.existsSync(p));
  if (!sysFont) throw new Error('未找到系统中文字体（微软雅黑），无法生成示例画面文字');
  fs.copyFileSync(sysFont, path.join(workDir, 'font.ttc'));

  const totalDur = roundTime(cursor);
  const filters: string[] = [
    'drawbox=x=0:y=0:w=1280:h=86:color=0x0f172a:t=fill',
    "drawtext=fontfile=font.ttc:text='示例素材演示':fontsize=26:fontcolor=0xcbd5e1:x=42:y=28",
  ];
  DEMO_LINES.forEach((line, i) => {
    const seg = transcript[i];
    const txtFile = `cap_${i}.txt`;
    fs.writeFileSync(path.join(workDir, txtFile), wrapCaption(line.text), 'utf8');
    filters.push(
      `drawtext=fontfile=font.ttc:textfile=${txtFile}:fontsize=40:line_spacing=12:fontcolor=white:bordercolor=black:borderw=2:x=(w-text_w)/2:y=250:enable='between(t,${seg.start},${seg.end})'`,
    );
    filters.push(
      `drawtext=fontfile=font.ttc:text='第 ${i + 1} 句 · ${seg.start.toFixed(1)}s':fontsize=22:fontcolor=0x94a3b8:x=42:y=640:enable='between(t,${seg.start},${seg.end})'`,
    );
  });

  const enc = await ffmpegOk([
    '-y', '-f', 'lavfi', '-i', `color=c=0x1e293b:s=1280x720:r=30:d=${totalDur}`,
    '-i', fullWav,
    '-vf', filters.join(','),
    '-map', '0:v', '-map', '1:a',
    '-t', String(totalDur),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
    outMp4,
  ], workDir);
  if (!enc.ok) throw new Error(`示例视频渲染失败：${enc.stderr.slice(-300)}`);

  fs.writeFileSync(metaJson, JSON.stringify({ transcript }, null, 2), 'utf8');
  try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* 清理失败不影响使用 */ }

  const probed = await probeMedia(outMp4);
  return { asset: { ...probed, name: '示例素材.mp4' }, transcript };
}
