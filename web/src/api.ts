import type { CutSuggestion, DraftMeta, DraftSummary, LibraryCategory, LibraryItem, MediaAsset, ProjectDoc, TranscriptSegment } from '../../shared/types';
import type { Action } from '../../shared/actions';
import type { ModelSettings } from './store';

async function postJson<T>(url: string, body: unknown, method = 'POST'): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败（HTTP ${res.status}）`);
  }
  return data as T;
}

export async function importPaths(paths: string[]): Promise<{ assets: MediaAsset[]; errors: string[] }> {
  return postJson('/api/media/import', { paths });
}

export async function createSample(variant: number): Promise<MediaAsset> {
  const data = await postJson<{ asset?: MediaAsset; error?: string }>('/api/media/sample', { variant });
  if (!data.asset) throw new Error(data.error || '生成示例素材失败');
  return data.asset;
}

export async function fetchSkills(): Promise<Array<{ name: string; description: string }>> {
  const res = await fetch('/api/skills');
  const data = await res.json();
  return data.skills ?? [];
}

// ---------- 草稿箱 ----------
export interface DraftOpenResponse {
  meta: DraftMeta;
  doc: ProjectDoc;
  missingPaths?: string[];
}

export async function listDrafts(): Promise<DraftSummary[]> {
  const res = await fetch('/api/drafts');
  return (await res.json()).drafts ?? [];
}
export function createDraftApi(name?: string): Promise<DraftOpenResponse> {
  return postJson('/api/drafts', { name });
}
export async function openDraftApi(id: string): Promise<DraftOpenResponse> {
  const res = await fetch(`/api/drafts/${encodeURIComponent(id)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '打开草稿失败');
  return data;
}
export function saveDraftApi(id: string, doc: ProjectDoc): Promise<{ meta: DraftMeta }> {
  return postJson(`/api/drafts/${encodeURIComponent(id)}`, { doc }, 'PUT');
}
export function renameDraftApi(id: string, name: string): Promise<{ meta: DraftMeta }> {
  return postJson(`/api/drafts/${encodeURIComponent(id)}`, { name }, 'PATCH');
}
export function duplicateDraftApi(id: string): Promise<DraftOpenResponse> {
  return postJson(`/api/drafts/${encodeURIComponent(id)}/duplicate`, {});
}
export function deleteDraftApi(id: string): Promise<{ ok: boolean }> {
  return postJson(`/api/drafts/${encodeURIComponent(id)}`, {}, 'DELETE');
}

// ---------- 个人素材库 ----------
export async function listLibrary(): Promise<LibraryItem[]> {
  const res = await fetch('/api/library');
  return (await res.json()).items ?? [];
}
export function importToLibrary(paths: string[], category: LibraryCategory): Promise<{ items: LibraryItem[] }> {
  return postJson('/api/library/import', { paths, category });
}
export function collectToLibrary(asset: MediaAsset, category?: LibraryCategory): Promise<{ item: LibraryItem }> {
  return postJson('/api/library/collect', { asset, category });
}
export function createTextPreset(name: string, preset: Record<string, unknown>): Promise<{ item: LibraryItem }> {
  return postJson('/api/library/preset', { name, category: 'text', preset });
}
export function renameLibraryApi(id: string, name: string): Promise<{ item: LibraryItem }> {
  return postJson(`/api/library/${encodeURIComponent(id)}`, { name }, 'PATCH');
}
export function deleteLibraryApi(id: string): Promise<{ ok: boolean }> {
  return postJson(`/api/library/${encodeURIComponent(id)}`, {}, 'DELETE');
}
export async function resetBuiltinLibrary(): Promise<LibraryItem[]> {
  const data = await postJson<{ items: LibraryItem[] }>('/api/library/reset-builtin', {});
  return data.items;
}

// ---------- Skill 管理 ----------
export interface ManagedSkill {
  name: string;
  description: string;
  body: string;
  filePath: string;
  enabled: boolean;
  builtin: boolean;
}

export async function fetchManagedSkills(): Promise<ManagedSkill[]> {
  const res = await fetch('/api/skills/manage');
  return (await res.json()).skills ?? [];
}
export function toggleSkillApi(name: string, enabled: boolean): Promise<{ skills: ManagedSkill[] }> {
  return postJson('/api/skills/toggle', { name, enabled });
}
export function saveSkillApi(body: { name?: string; originalName?: string; description: string; body: string }): Promise<{ skills: ManagedSkill[] }> {
  return postJson('/api/skills/save', body);
}
export async function deleteSkillApi(name: string): Promise<ManagedSkill[]> {
  const data = await postJson<{ skills: ManagedSkill[] }>(`/api/skills/${encodeURIComponent(name)}`, {}, 'DELETE');
  return data.skills;
}

// ---------- 偏好设置 ----------
export interface AppPrefs {
  disabledSkills: string[];
  assetSkillPromptDone: boolean;
}
export async function getPreferences(): Promise<AppPrefs> {
  const res = await fetch('/api/preferences');
  return res.json();
}
export function updatePreferences(patch: Partial<AppPrefs>): Promise<AppPrefs> {
  return postJson('/api/preferences', patch, 'PATCH');
}

// ---------- AI 与模型 ----------
export interface ChatResponse {
  reply?: string;
  actions?: Action[];
  skillUsed?: string[];
  libraryChanged?: boolean;
  error?: string;
}

export function sendChat(body: {
  message: string;
  project: ProjectDoc;
  selectedIds: string[];
  options: { magnetic: boolean; playhead: number };
  settings: ModelSettings;
}): Promise<ChatResponse> {
  return postJson('/api/chat', {
    message: body.message,
    project: body.project,
    selectedIds: body.selectedIds,
    options: body.options,
    provider: body.settings.provider,
    modelConfig: {
      baseUrl: body.settings.baseUrl,
      apiKey: body.settings.apiKey,
      model: body.settings.model,
    },
  });
}

export interface ExportResponse {
  ok: boolean;
  outputPath?: string;
  outputUrl?: string;
  duration?: number;
  reusedSegments?: number;
  renderedSegments?: number;
  note?: string;
  error?: string;
}

export function exportVideo(project: ProjectDoc): Promise<ExportResponse> {
  return postJson('/api/export', { project });
}

export function testModelConnection(modelConfig: { baseUrl: string; apiKey: string; model: string }): Promise<{ ok: boolean; error?: string; message?: string }> {
  return postJson('/api/model/test', { modelConfig });
}

export function streamUrlForPath(p: string): string {
  return `/api/media/stream?path=${encodeURIComponent(p)}`;
}

// ---------- 口播粗剪与本地语音识别 ----------
export function fetchDemoTalk(): Promise<{ asset: MediaAsset; transcript: TranscriptSegment[] }> {
  return postJson('/api/transcript/demo', {});
}

export function startAsrApi(path: string, model: 'base' | 'small'): Promise<{ jobId: string }> {
  return postJson('/api/asr/transcribe', { path, model });
}

export interface AsrJobInfo {
  id: string;
  state: 'loading-model' | 'extracting-audio' | 'transcribing' | 'done' | 'error';
  progress: number | null;
  message: string;
  segments?: TranscriptSegment[];
  error?: string;
}

export async function fetchAsrJob(id: string): Promise<AsrJobInfo> {
  const res = await fetch(`/api/asr/job?id=${encodeURIComponent(id)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '查询识别进度失败');
  return data;
}

export function detectSilencesApi(path: string, minDuration: number): Promise<{ silences: Array<{ start: number; end: number }> }> {
  return postJson('/api/silence/detect', { path, minDuration });
}

export function aiSuggestCutsApi(
  transcript: TranscriptSegment[],
  settings: ModelSettings,
  instruction?: string,
): Promise<{ suggestions: CutSuggestion[] }> {
  return postJson('/api/roughcut/ai-suggest', {
    transcript,
    modelConfig: { baseUrl: settings.baseUrl, apiKey: settings.apiKey, model: settings.model },
    instruction,
  });
}

export function exportSrtApi(name: string, content: string): Promise<{ ok: boolean; outputPath: string }> {
  return postJson('/api/export/srt', { name, content });
}
