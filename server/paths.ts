import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT = process.cwd();
/** 打包后指向 resources 目录（放 ffmpeg、dist-web、内置 skills），开发时为项目根目录 */
export const RESOURCE_DIR = process.env.LINGCUT_RESOURCE_DIR || ROOT;
/** 打包模式下由桌面主进程注入 userData/data，所有可写数据落到系统用户目录 */
export const IS_PACKAGED = Boolean(process.env.LINGCUT_DATA_DIR);
export const USER_DATA_DIR = IS_PACKAGED ? path.dirname(process.env.LINGCUT_DATA_DIR!) : ROOT;
export const DATA_ROOT = process.env.LINGCUT_DATA_DIR || path.join(ROOT, 'data');

const resFfmpeg = path.join(RESOURCE_DIR, 'vendor', 'ffmpeg', 'ffmpeg.exe');
const resFfprobe = path.join(RESOURCE_DIR, 'vendor', 'ffmpeg', 'ffprobe.exe');
export const FFMPEG = fs.existsSync(resFfmpeg) ? resFfmpeg : (fs.existsSync(path.join(ROOT, 'vendor/ffmpeg/ffmpeg.exe')) ? path.join(ROOT, 'vendor/ffmpeg/ffmpeg.exe') : 'ffmpeg');
export const FFPROBE = fs.existsSync(resFfprobe) ? resFfprobe : (fs.existsSync(path.join(ROOT, 'vendor/ffmpeg/ffprobe.exe')) ? path.join(ROOT, 'vendor/ffmpeg/ffprobe.exe') : 'ffprobe');

// 避免与 Chromium 自带的 Cache 目录（Windows 下大小写不敏感会撞车）重名
export const CACHE_DIR = IS_PACKAGED ? path.join(USER_DATA_DIR, 'lingcut-cache') : path.join(ROOT, '.cache');
export const THUMB_DIR = path.join(CACHE_DIR, 'thumbs');
export const WAVE_DIR = path.join(CACHE_DIR, 'waveforms');
export const SEGMENT_DIR = path.join(CACHE_DIR, 'segments');
export const SAMPLE_DIR = path.join(CACHE_DIR, 'samples');
export const REVERSE_DIR = path.join(CACHE_DIR, 'reversed');
export const JOBS_DIR = path.join(CACHE_DIR, 'jobs');
export const EXPORT_DIR = IS_PACKAGED ? path.join(USER_DATA_DIR, 'exports') : path.join(ROOT, 'exports');
export const SKILLS_DIR = IS_PACKAGED ? path.join(DATA_ROOT, 'skills') : path.join(ROOT, 'skills');
export const BUILTIN_SKILLS_SOURCE = path.join(RESOURCE_DIR, 'skills');

for (const dir of [CACHE_DIR, THUMB_DIR, WAVE_DIR, SEGMENT_DIR, SAMPLE_DIR, REVERSE_DIR, JOBS_DIR, EXPORT_DIR, SKILLS_DIR, DATA_ROOT]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const shortHash = (input: string): string =>
  crypto.createHash('sha1').update(input).digest('hex').slice(0, 16);
