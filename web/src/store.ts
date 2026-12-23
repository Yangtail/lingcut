import { create } from 'zustand';
import type { Action } from '../../shared/actions';
import type { CutSuggestion, DraftMeta, LibraryItem, ProjectDoc } from '../../shared/types';
import { createDefaultProject } from '../../shared/types';
import { applyActions } from '../../shared/reducer';
import {
  beginGesture, commitActions, endGesture, initHistory, redoHistory, undoHistory, type History,
} from '../../shared/history';
import { computeDiff, type DiffSummary } from '../../shared/diff';
import { saveDraftApi } from './api';

export type PanelKey = 'chat' | 'preview' | 'timeline' | 'pool';
export interface PanelLayout {
  chatWidth: number;
  previewRatio: number;
  poolWidth: number;
  visible: Record<PanelKey, boolean>;
}

const DEFAULT_LAYOUT: PanelLayout = {
  chatWidth: 410,
  previewRatio: 0.48,
  poolWidth: 204,
  visible: { chat: true, preview: true, timeline: true, pool: false },
};

export interface ModelSettings {
  provider: 'demo' | 'openai';
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  skillUsed?: string[];
}

export interface PreviewDraft {
  prompt: string;
  actions: Action[];
  after: ProjectDoc;
  summary: DiffSummary;
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* 隐私模式下忽略 */ }
}

interface StoreState {
  history: History;
  selectedIds: string[];
  playhead: number;
  playing: boolean;
  toolMode: 'select' | 'manual-cut' | 'auto-cut';
  autoCutInterval: number;
  stretchRetime: boolean;
  snapEnabled: boolean;
  magnetic: boolean;
  draft: PreviewDraft | null;
  previewOverride: { url: string; label: string } | null;
  messages: ChatMessage[];
  skills: Array<{ name: string; description: string }>;
  libraryItems: LibraryItem[];
  setLibraryItems: (items: LibraryItem[]) => void;
  settings: ModelSettings;
  settingsOpen: boolean;
  exportOpen: boolean;
  notice: string | null;
  view: 'home' | 'editor';
  draftMeta: DraftMeta | null;
  saveState: 'saved' | 'saving' | 'dirty';
  lastSavedRev: number;
  layout: PanelLayout;
  suggestions: CutSuggestion[];
  setSuggestions: (s: CutSuggestion[]) => void;
  updateSuggestion: (id: string, patch: Partial<CutSuggestion>) => void;
  removeSuggestion: (id: string) => void;
  auditRange: { start: number; end: number } | null;
  playAuditRange: (r: { start: number; end: number }) => void;
  clearAuditRange: () => void;
  previewCutRanges: Array<{ start: number; end: number }> | null;
  startPreviewCuts: (ranges: Array<{ start: number; end: number }>) => void;
  stopPreviewCuts: () => void;
  leftPanelMode: 'rough' | 'chat';
  setLeftPanelMode: (m: 'rough' | 'chat') => void;
  previewMode: 'canvas' | 'review';
  setPreviewMode: (m: 'canvas' | 'review') => void;

  enterDraft: (meta: DraftMeta, doc: ProjectDoc, extraNotice?: string) => void;
  goHome: () => void;
  setDraftNameLocal: (name: string) => void;
  saveDraftNow: () => Promise<boolean>;
  markDirty: () => void;
  setSaveState: (s: 'saved' | 'saving' | 'dirty') => void;
  setLayout: (patch: Partial<PanelLayout>) => void;
  togglePanel: (key: PanelKey) => void;
  resetLayout: () => void;

  doc: () => ProjectDoc;
  commit: (actions: Action[], clearDraft?: boolean) => void;
  beginGesture: () => void;
  endGesture: () => void;
  undo: () => void;
  redo: () => void;
  setSelected: (ids: string[]) => void;
  setPlayhead: (t: number) => void;
  setPlaying: (p: boolean) => void;
  setToolMode: (m: 'select' | 'manual-cut' | 'auto-cut') => void;
  setAutoCutInterval: (sec: number) => void;
  setStretchRetime: (v: boolean) => void;
  setSnapEnabled: (v: boolean) => void;
  setMagnetic: (v: boolean) => void;
  stageDraft: (prompt: string, actions: Action[]) => boolean;
  applyDraft: () => void;
  discardDraft: () => void;
  setPreviewOverride: (v: { url: string; label: string } | null) => void;
  pushMessage: (msg: Omit<ChatMessage, 'id'>) => void;
  setSkills: (skills: Array<{ name: string; description: string }>) => void;
  updateSettings: (patch: Partial<ModelSettings>) => void;
  setSettingsOpen: (v: boolean) => void;
  setExportOpen: (v: boolean) => void;
  showNotice: (text: string) => void;
}

export const useStore = create<StoreState>((set, get) => ({
  history: initHistory(createDefaultProject()),
  selectedIds: [],
  playhead: 0,
  playing: false,
  toolMode: 'select',
  autoCutInterval: 1,
  stretchRetime: false,
  snapEnabled: loadJson('lingcut.snap', true) as boolean,
  magnetic: loadJson('lingcut.magnetic', true) as boolean,
  draft: null,
  previewOverride: null,
  messages: [
    {
      id: 'welcome',
      role: 'assistant',
      text: '你好，我是你的 AI 剪辑副驾。\n\n直接在下方输入剪辑指令（如“掐头1秒”“删掉选中片段”“在播放头切分”），我会先给出变更预览，你确认后再应用到时间轴，支持 Ctrl+Z 撤销。',
    },
  ],
  skills: [],
  libraryItems: [],
  setLibraryItems: (items) => set({ libraryItems: items }),
  settings: loadJson('lingcut.settings', { provider: 'demo', baseUrl: '', apiKey: '', model: '' } as ModelSettings),
  settingsOpen: false,
  exportOpen: false,
  notice: null,
  view: 'home',
  draftMeta: null,
  saveState: 'saved',
  lastSavedRev: 0,
  layout: (() => {
    const l = loadJson('lingcut.layout.v3', DEFAULT_LAYOUT);
    return { ...DEFAULT_LAYOUT, ...l, visible: { ...DEFAULT_LAYOUT.visible, ...(l.visible ?? {}) } };
  })(),
  suggestions: [],
  setSuggestions: (s) => set({ suggestions: s }),
  updateSuggestion: (id, patch) =>
    set((s) => ({ suggestions: s.suggestions.map((it) => (it.id === id ? { ...it, ...patch } : it)) })),
  removeSuggestion: (id) => set((s) => ({ suggestions: s.suggestions.filter((it) => it.id !== id) })),
  auditRange: null,
  playAuditRange: (r) => {
    saveJson('lingcut.previewMode', 'review');
    set({ previewMode: 'review', auditRange: r, playhead: Math.max(0, r.start), playing: true, previewOverride: null });
  },
  clearAuditRange: () => set({ auditRange: null }),
  previewCutRanges: null,
  startPreviewCuts: (ranges) => {
    const sorted = [...ranges].sort((a, b) => a.start - b.start);
    saveJson('lingcut.previewMode', 'review');
    set({ previewMode: 'review', previewCutRanges: sorted, auditRange: null, playing: true, previewOverride: null });
  },
  stopPreviewCuts: () => set({ previewCutRanges: null }),
  leftPanelMode: loadJson<string>('lingcut.leftMode', 'rough') === 'chat' ? 'chat' : 'rough',
  setLeftPanelMode: (m) => {
    saveJson('lingcut.leftMode', m);
    set({ leftPanelMode: m });
  },
  previewMode: loadJson<string>('lingcut.previewMode', 'canvas') === 'review' ? 'review' : 'canvas',
  setPreviewMode: (m) => {
    saveJson('lingcut.previewMode', m);
    set({ previewMode: m, playing: m === 'review' ? get().playing : false });
  },

  enterDraft: (meta, doc, extraNotice) =>
    set(() => ({
      view: 'editor',
      draftMeta: meta,
      history: initHistory(doc),
      lastSavedRev: doc.revision,
      saveState: 'saved',
      selectedIds: [],
      playhead: 0,
      playing: false,
      draft: null,
      previewOverride: null,
      suggestions: [],
      auditRange: null,
      previewCutRanges: null,
      messages: [{
        id: `welcome_${meta.id}`,
        role: 'assistant',
        text: `已打开草稿「${meta.name}」。你可以手动剪辑，或选中片段后在下方给我下指令。方案会先预览再确认应用，所有修改会自动保存。${extraNotice ? '\n\n注意：' + extraNotice : ''}`,
      }],
      ...(extraNotice ? { notice: extraNotice } : {}),
    })),
  goHome: () => set({ view: 'home', playing: false }),
  setDraftNameLocal: (name) => set((s) => ({
    draftMeta: s.draftMeta ? { ...s.draftMeta, name } : null,
    history: { ...s.history, present: { ...s.history.present, name } },
  })),
  markDirty: () => {
    const s = get();
    if (s.draftMeta && s.view === 'editor' && s.history.present.revision !== s.lastSavedRev) {
      if (s.saveState !== 'dirty') set({ saveState: 'dirty' });
    }
  },
  setSaveState: (st) => set({ saveState: st }),
  saveDraftNow: async () => {
    const s = get();
    if (!s.draftMeta) return false;
    set({ saveState: 'saving' });
    try {
      const doc = s.doc();
      const res = await saveDraftApi(s.draftMeta.id, doc);
      set(() => ({ draftMeta: res.meta, saveState: 'saved', lastSavedRev: doc.revision }));
      return true;
    } catch {
      set({ saveState: 'dirty' });
      return false;
    }
  },
  setLayout: (patch) =>
    set((s) => {
      const layout = { ...s.layout, ...patch };
      saveJson('lingcut.layout.v3', layout);
      return { layout };
    }),
  togglePanel: (key) =>
    set((s) => {
      const visible = { ...s.layout.visible, [key]: !s.layout.visible[key] };
      const layout = { ...s.layout, visible };
      saveJson('lingcut.layout.v3', layout);
      return { layout };
    }),
  resetLayout: () => {
    saveJson('lingcut.layout.v3', DEFAULT_LAYOUT);
    set({ layout: DEFAULT_LAYOUT });
  },

  doc: () => get().history.present,
  commit: (actions, clearDraft = true) => {
    if (!actions.length) return;
    set((s) => ({
      history: commitActions(s.history, actions),
      draft: clearDraft ? null : s.draft,
    }));
  },
  beginGesture: () => set((s) => ({ history: beginGesture(s.history), draft: null })),
  endGesture: () => set((s) => ({ history: endGesture(s.history) })),
  undo: () => set((s) => ({ history: undoHistory(s.history), draft: null })),
  redo: () => set((s) => ({ history: redoHistory(s.history), draft: null })),
  setSelected: (ids) => set({ selectedIds: Array.from(new Set(ids)) }),
  setPlayhead: (t) => set({ playhead: Math.max(0, Math.round(t * 1000) / 1000) }),
  setPlaying: (p) => set({ playing: p }),
  setToolMode: (m) => set({ toolMode: m, ...(m !== 'auto-cut' ? { playing: false } : {}) }),
  setAutoCutInterval: (sec) => set({ autoCutInterval: Math.max(0.25, Math.min(5, sec)) }),
  setStretchRetime: (v) => set({ stretchRetime: v }),
  setSnapEnabled: (v) => {
    saveJson('lingcut.snap', v);
    set({ snapEnabled: v });
  },
  setMagnetic: (v) => {
    saveJson('lingcut.magnetic', v);
    set({ magnetic: v });
  },
  stageDraft: (prompt, actions) => {
    const { after, summary } = computeDiff(get().doc(), actions);
    if (summary.isEmpty) return false;
    saveJson('lingcut.previewMode', 'canvas');
    set({ draft: { prompt, actions, after, summary }, playing: false, previewMode: 'canvas' });
    return true;
  },
  applyDraft: () => {
    const d = get().draft;
    if (!d) return;
    const next = applyActions(get().doc(), d.actions);
    set((s) => ({
      history: { past: [...s.history.past, s.history.present].slice(-99), present: next, future: [], gesture: null },
      draft: null,
    }));
  },
  discardDraft: () => set({ draft: null }),
  setPreviewOverride: (v) => set({ previewOverride: v, playing: false }),
  pushMessage: (msg) =>
    set((s) => ({
      messages: [...s.messages, { ...msg, id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }].slice(-80),
    })),
  setSkills: (skills) => set({ skills }),
  updateSettings: (patch) =>
    set((s) => {
      const settings = { ...s.settings, ...patch };
      saveJson('lingcut.settings', settings);
      return { settings };
    }),
  setSettingsOpen: (v) => set({ settingsOpen: v }),
  setExportOpen: (v) => set({ exportOpen: v }),
  showNotice: (text) => {
    set({ notice: text });
    setTimeout(() => {
      if (get().notice === text) set({ notice: null });
    }, 3600);
  },
}));
