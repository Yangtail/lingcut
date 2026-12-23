import fs from 'node:fs';
import path from 'node:path';
import type { LibraryCategory, LibraryItem, MediaAsset } from '../shared/types';
import { uid } from '../shared/types';
import { probeMedia } from './ffmpeg';
import { DATA_ROOT } from './paths';

const DATA_DIR = DATA_ROOT;
const LIB_DIR = path.join(DATA_DIR, 'library');
const LIB_FILES = path.join(DATA_DIR, 'library-files');
fs.mkdirSync(LIB_FILES, { recursive: true });
const META_FILE = path.join(LIB_DIR, 'library.json');
const INIT_MARK = path.join(LIB_DIR, '.initialized');

const nowIso = () => new Date().toISOString();

const STICKER_1_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9f0a"/><stop offset="1" stop-color="#ff375f"/></linearGradient></defs>
  <path d="M120 22l26 56 62 8-45 43 11 61-54-29-54 29 11-61-45-43 62-8z" fill="url(#g)" stroke="white" stroke-width="8" stroke-linejoin="round"/>
  <text x="120" y="135" font-family="Arial, sans-serif" font-size="34" font-weight="800" text-anchor="middle" fill="white">HOT</text>
</svg>`;

const STICKER_2_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="120" viewBox="0 0 260 120">
  <rect x="6" y="14" width="248" height="92" rx="46" fill="#0a84ff" stroke="white" stroke-width="6"/>
  <text x="130" y="74" font-family="Arial, Microsoft YaHei, sans-serif" font-size="36" font-weight="800" text-anchor="middle" fill="white">重点标记</text>
</svg>`;

function builtinPresets(): LibraryItem[] {
  const mk = (name: string, category: LibraryCategory, preset: Record<string, unknown>): LibraryItem => ({
    id: `preset_${uid('p')}`,
    name,
    category,
    kind: 'preset',
    duration: Number(preset.duration ?? 3),
    width: 0,
    height: 0,
    hasAudio: false,
    assetKind: 'video',
    preset,
    builtin: true,
    createdAt: nowIso(),
  });
  return [
    mk('丝滑叠化', 'transition', { transitionType: 'dissolve', duration: 0.5 }),
    mk('淡入黑场', 'transition', { transitionType: 'fadeblack', duration: 0.6 }),
    mk('轻柔淡入', 'transition', { transitionType: 'fadein', duration: 0.4 }),
    mk('经典白字标题', 'text', { text: '精彩时刻', textColor: '#ffffff', fontSize: 30, duration: 3.5 }),
    mk('醒目金黄重点', 'text', { text: '重点来了！', textColor: '#ffd60a', fontSize: 32, duration: 3 }),
    mk('清新薄荷字卡', 'text', { text: '小贴士 Tip', textColor: '#64d2ff', fontSize: 26, duration: 3 }),
    mk('入场弹性放大', 'animation', { anim: 'zoom-in' }),
    mk('轻微动感抖动', 'animation', { anim: 'shake' }),
    mk('呼吸浮动', 'animation', { anim: 'float' }),
    mk('黑白电影质感', 'effect', { filter: 'grayscale' }),
    mk('暖调复古胶片', 'effect', { filter: 'warm' }),
    mk('冷调清爽滤镜', 'effect', { filter: 'cool' }),
  ];
}

function writeStickerFiles(): string[] {
  const p1 = path.join(LIB_FILES, 'builtin-sticker-hot.svg');
  const p2 = path.join(LIB_FILES, 'builtin-sticker-tag.svg');
  fs.writeFileSync(p1, STICKER_1_SVG, 'utf8');
  fs.writeFileSync(p2, STICKER_2_SVG, 'utf8');
  return [p1, p2];
}

function readAll(): LibraryItem[] {
  try {
    if (fs.existsSync(META_FILE)) {
      const data = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
      if (Array.isArray(data)) return data;
    }
  } catch { /* 忽略损坏读取 */ }
  return [];
}

function writeAll(items: LibraryItem[]) {
  fs.mkdirSync(LIB_DIR, { recursive: true });
  fs.writeFileSync(META_FILE, JSON.stringify(items, null, 2), 'utf8');
}

export function ensureLibraryInitialized() {
  if (fs.existsSync(INIT_MARK)) return;
  fs.mkdirSync(LIB_DIR, { recursive: true });
  const [p1, p2] = writeStickerFiles();
  const sticker1: LibraryItem = {
    id: uid('lib'), name: '热榜星标贴纸', category: 'sticker', kind: 'file', filePath: p1,
    duration: 4, width: 240, height: 240, hasAudio: false, assetKind: 'image',
    builtin: true, createdAt: nowIso(),
  };
  const sticker2: LibraryItem = {
    id: uid('lib'), name: '蓝色重点标签贴纸', category: 'sticker', kind: 'file', filePath: p2,
    duration: 4, width: 260, height: 120, hasAudio: false, assetKind: 'image',
    builtin: true, createdAt: nowIso(),
  };
  writeAll([...builtinPresets(), sticker1, sticker2]);
  fs.writeFileSync(INIT_MARK, '1', 'utf8');
}

export function listLibrary(): LibraryItem[] {
  ensureLibraryInitialized();
  return readAll().map((it) => {
    if (it.kind === 'file' && it.assetKind === 'image' && it.filePath?.endsWith('.svg')) {
      return { ...it, thumbUrl: `/api/library/file?path=${encodeURIComponent(it.filePath)}` };
    }
    return it;
  });
}

function copyIntoLibrary(srcPath: string, id: string): string {
  const safeBase = path.basename(srcPath).replace(/[\\/:*?"<>|]/g, '_');
  const dest = path.join(LIB_FILES, `${id}_${safeBase}`);
  fs.copyFileSync(srcPath, dest);
  return dest;
}

export async function importLibraryFiles(paths: string[], category: LibraryCategory): Promise<LibraryItem[]> {
  ensureLibraryInitialized();
  const items = readAll();
  const added: LibraryItem[] = [];
  for (const p of paths) {
    if (!fs.existsSync(p)) continue;
    const id = uid('lib');
    if (category === 'sticker') {
      const dest = copyIntoLibrary(p, id);
      const item: LibraryItem = {
        id, name: path.basename(p), category: 'sticker', kind: 'file', filePath: dest,
        duration: 5, width: 0, height: 0, hasAudio: false, assetKind: 'image',
        thumbUrl: `/api/library/file?path=${encodeURIComponent(dest)}`,
        createdAt: nowIso(),
      };
      items.push(item);
      added.push(item);
    } else if (category === 'audio' || category === 'video') {
      const dest = copyIntoLibrary(p, id);
      const probed = await probeMedia(dest);
      const item: LibraryItem = {
        id, name: probed.name, category: category === 'audio' ? 'audio' : 'video', kind: 'file', filePath: dest,
        duration: probed.duration, width: probed.width, height: probed.height, hasAudio: probed.hasAudio,
        assetKind: category === 'audio' ? 'audio' : 'video', thumbUrl: probed.thumbUrl,
        createdAt: nowIso(),
      };
      items.push(item);
      added.push(item);
    }
  }
  writeAll(items);
  return listLibrary().filter((it) => added.some((a) => a.id === it.id));
}

export async function collectAssetToLibrary(asset: MediaAsset, category?: LibraryCategory): Promise<LibraryItem> {
  ensureLibraryInitialized();
  if (!fs.existsSync(asset.path)) throw new Error(`原素材文件不存在：${asset.path}`);
  const cat: LibraryCategory = category ?? (asset.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'sticker' : 'video');
  const items = readAll();
  const id = uid('lib');
  const dest = copyIntoLibrary(asset.path, id);
  const item: LibraryItem = {
    id, name: asset.name, category: cat, kind: 'file', filePath: dest,
    duration: asset.duration || (cat === 'sticker' ? 5 : 3), width: asset.width, height: asset.height,
    hasAudio: asset.hasAudio, assetKind: cat === 'audio' ? 'audio' : cat === 'sticker' ? 'image' : 'video',
    thumbUrl: cat === 'sticker' ? `/api/library/file?path=${encodeURIComponent(dest)}` : asset.thumbUrl,
    createdAt: nowIso(),
  };
  items.push(item);
  writeAll(items);
  return item;
}

export function createLibraryPreset(name: string, category: LibraryCategory, preset: Record<string, unknown>): LibraryItem {
  ensureLibraryInitialized();
  const items = readAll();
  const item: LibraryItem = {
    id: uid('lib'), name: name.trim().slice(0, 60) || '自定义预设', category, kind: 'preset', preset,
    duration: Number(preset.duration ?? 3), width: 0, height: 0, hasAudio: false, assetKind: 'video', createdAt: nowIso(),
  };
  items.push(item);
  writeAll(items);
  return item;
}

export function renameLibraryItem(id: string, name: string): LibraryItem | null {
  const items = readAll();
  const it = items.find((x) => x.id === id);
  if (!it || !name.trim()) return null;
  it.name = name.trim().slice(0, 60);
  writeAll(items);
  return it;
}

export function deleteLibraryItem(id: string): boolean {
  const items = readAll();
  const idx = items.findIndex((x) => x.id === id);
  if (idx < 0) return false;
  const [removed] = items.splice(idx, 1);
  if (removed.filePath && path.resolve(removed.filePath).startsWith(path.resolve(LIB_FILES))) {
    try { fs.unlinkSync(removed.filePath); } catch { /* 文件已不存在忽略 */ }
  }
  writeAll(items);
  return true;
}

export function resetBuiltinPresets(): LibraryItem[] {
  const items = readAll();
  const presets = builtinPresets();
  for (const p of presets) {
    const dup = items.find((it) => it.kind === 'preset' && it.category === p.category && it.name === p.name);
    if (!dup) items.push(p);
  }
  writeAll(items);
  return listLibrary();
}
