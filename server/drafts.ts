import fs from 'node:fs';
import path from 'node:path';
import type { DraftMeta, DraftSummary, ProjectDoc } from '../shared/types';
import { createDefaultProject, getMainTrackId, itemsOnTrack, timelineDuration, uid } from '../shared/types';
import { probeMedia } from './ffmpeg';
import { DATA_ROOT, THUMB_DIR } from './paths';

const DRAFTS_DIR = path.join(DATA_ROOT, 'drafts');
fs.mkdirSync(DRAFTS_DIR, { recursive: true });

interface DraftFile {
  meta: DraftMeta;
  doc: ProjectDoc;
}

const validId = (id: string) => /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const fileOf = (id: string) => path.join(DRAFTS_DIR, `${id}.json`);

function atomicWrite(file: string, content: string) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function readFileRaw(id: string): DraftFile | null {
  if (!validId(id)) return null;
  const f = fileOf(id);
  if (!fs.existsSync(f)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(f, 'utf8')) as DraftFile;
    if (!parsed?.doc || !parsed?.meta) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeDraftFile(file: DraftFile) {
  atomicWrite(fileOf(file.meta.id), JSON.stringify(file));
}

export function listDrafts(): DraftSummary[] {
  if (!fs.existsSync(DRAFTS_DIR)) return [];
  const out: DraftSummary[] = [];
  for (const name of fs.readdirSync(DRAFTS_DIR)) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    const f = readFileRaw(id);
    if (!f) continue;
    const mainId = getMainTrackId(f.doc);
    const coverItem = mainId
      ? itemsOnTrack(f.doc, mainId).find((it) => {
          const a = f.doc.assets.find((x) => x.id === it.assetId);
          return a?.thumbUrl;
        })
      : undefined;
    const coverAsset = coverItem
      ? f.doc.assets.find((a) => a.id === coverItem.assetId)
      : f.doc.assets.find((a) => a.thumbUrl);
    out.push({
      ...f.meta,
      duration: timelineDuration(f.doc),
      itemCount: f.doc.items.length,
      coverUrl: coverAsset?.thumbUrl,
    });
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function createDraft(name?: string): DraftFile {
  const id = uid('draft');
  const now = new Date().toISOString();
  const finalName = name?.trim() || `未命名草稿 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
  const doc = createDefaultProject();
  doc.name = finalName;
  const meta: DraftMeta = { id, name: finalName, createdAt: now, updatedAt: now };
  writeDraftFile({ meta, doc });
  return { meta, doc };
}

export function saveDraft(id: string, doc: ProjectDoc): DraftMeta | null {
  const existing = readFileRaw(id);
  const now = new Date().toISOString();
  const meta: DraftMeta = existing
    ? { ...existing.meta, updatedAt: now, name: doc.name || existing.meta.name }
    : { id, name: doc.name || '未命名草稿', createdAt: now, updatedAt: now };
  if (!validId(meta.id)) return null;
  writeDraftFile({ meta, doc: { ...doc, name: meta.name } });
  return meta;
}

export function renameDraft(id: string, name: string): DraftMeta | null {
  const clean = name.trim().slice(0, 60);
  if (!clean) return null;
  const f = readFileRaw(id);
  if (!f) return null;
  f.meta.name = clean;
  f.meta.updatedAt = new Date().toISOString();
  f.doc.name = clean;
  writeDraftFile(f);
  return f.meta;
}

export function duplicateDraft(id: string): DraftFile | null {
  const f = readFileRaw(id);
  if (!f) return null;
  const newId = uid('draft');
  const now = new Date().toISOString();
  const meta: DraftMeta = { ...f.meta, id: newId, name: `${f.meta.name} 副本`.slice(0, 60), createdAt: now, updatedAt: now };
  const copy = { meta, doc: structuredClone(f.doc) };
  writeDraftFile(copy);
  return copy;
}

export function deleteDraft(id: string): boolean {
  if (!validId(id)) return false;
  const f = fileOf(id);
  if (!fs.existsSync(f)) return false;
  fs.unlinkSync(f);
  return true;
}

export async function readDraftWithAssets(id: string): Promise<{ meta: DraftMeta; doc: ProjectDoc; missingPaths: string[] } | null> {
  const f = readFileRaw(id);
  if (!f) return null;
  const missingPaths: string[] = [];
  const assets = [] as ProjectDoc['assets'];
  for (const a of f.doc.assets) {
    if (!a.path || !fs.existsSync(a.path)) {
      missingPaths.push(a.path || a.name);
      assets.push(a);
      continue;
    }
    // 缩略图缓存若被清理则重新生成，保留原 asset.id 不动时间轴引用
    const thumbMissing = a.thumbUrl && a.thumbUrl.startsWith('/thumbs/') &&
      !fs.existsSync(path.join(THUMB_DIR, path.basename(a.thumbUrl)));
    if (thumbMissing || (!a.thumbUrl && a.kind !== 'audio')) {
      try {
        const re = await probeMedia(a.path);
        assets.push({ ...a, duration: re.duration, thumbUrl: re.thumbUrl, width: re.width, height: re.height });
        continue;
      } catch { /* 保留原信息 */ }
    }
    assets.push(a);
  }
  return { meta: f.meta, doc: { ...f.doc, assets }, missingPaths };
}
