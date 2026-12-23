import { useEffect, useMemo, useState } from 'react';
import type { LibraryCategory, LibraryItem } from '../../../shared/types';
import {
  createTextPreset, deleteLibraryApi, importToLibrary, listLibrary, renameLibraryApi, resetBuiltinLibrary,
} from '../api';
import { useStore } from '../store';
import { setAssetDragData } from '../utils/dnd';
import { IconClose, IconFilm as FilmIcon, IconPencil, IconPlus, IconSparkles, IconTrash } from './Icons';

export const CATEGORY_LABELS: Record<LibraryCategory | 'all', string> = {
  all: '全部', video: '视频', sticker: '贴纸', audio: '音频', transition: '转场', text: '文本', animation: '动画', effect: '特效',
};

const EXT_GROUPS: Record<string, LibraryCategory> = {
  '.png': 'sticker', '.jpg': 'sticker', '.jpeg': 'sticker', '.webp': 'sticker', '.gif': 'sticker', '.svg': 'sticker',
  '.mp3': 'audio', '.wav': 'audio', '.m4a': 'audio', '.aac': 'audio', '.flac': 'audio', '.ogg': 'audio',
  '.mp4': 'video', '.mov': 'video', '.mkv': 'video', '.webm': 'video', '.avi': 'video', '.m4v': 'video',
};

interface Props {
  compact?: boolean;
  hasSelection?: boolean;
  onUseItem?: (item: LibraryItem) => void;
}

export function LibraryBrowser({ compact = false, hasSelection = false, onUseItem }: Props) {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [category, setCategory] = useState<LibraryCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [importMode, setImportMode] = useState<'auto' | 'sticker' | 'audio' | 'video'>('auto');
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<LibraryItem | null>(null);
  const [showNewText, setShowNewText] = useState(false);
  const [textForm, setTextForm] = useState({ name: '', text: '', color: '#ffd60a' });

  const showNotice = useStore((s) => s.showNotice);
  const setLibraryItems = useStore((s) => s.setLibraryItems);

  const reload = async () => {
    const data = await listLibrary();
    setItems(data);
    setLibraryItems(data);
  };

  useEffect(() => {
    reload().catch(() => undefined);
    const listener = () => { reload().catch(() => undefined); };
    window.addEventListener('lingcut:refresh-library', listener);
    return () => window.removeEventListener('lingcut:refresh-library', listener);
  }, []);

  const filtered = useMemo(() => items.filter((it) => {
    if (category !== 'all' && it.category !== category) return false;
    if (query.trim() && !it.name.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  }), [items, category, query]);

  const onImport = async () => {
    if (!window.lingcutDesktop) {
      showNotice('请在独立桌面窗口中使用本地文件导入');
      return;
    }
    const paths = await window.lingcutDesktop.pickMedia();
    if (!paths.length) return;
    setBusy(true);
    try {
      if (importMode !== 'auto') {
        await importToLibrary(paths, importMode);
      } else {
        const buckets: Record<string, string[]> = {};
        for (const p of paths) {
          const ext = '.' + (p.split('.').pop() || '').toLowerCase();
          const cat = EXT_GROUPS[ext] || 'video';
          buckets[cat] = [...(buckets[cat] ?? []), p];
        }
        for (const [cat, list] of Object.entries(buckets)) {
          await importToLibrary(list, cat as LibraryCategory);
        }
      }
      await reload();
      showNotice(`已导入 ${paths.length} 个素材到个人素材库`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '导入失败');
    } finally {
      setBusy(false);
    }
  };

  const fileUrl = (it: LibraryItem) => `/api/library/file?path=${encodeURIComponent(it.filePath || '')}`;

  const renderThumb = (it: LibraryItem) => {
    if (it.kind === 'file') {
      if (it.assetKind === 'image') {
        return (
          <div className="lib-thumb checker" onClick={() => setPreviewItem(it)} title="点击预览大图">
            <img src={it.thumbUrl || fileUrl(it)} alt="" />
          </div>
        );
      }
      return (
        <div className="lib-thumb" onClick={() => setPreviewItem(it)} title="点击预览素材">
          {it.thumbUrl ? <img src={it.thumbUrl} alt="" /> : <div className="lib-icon-placeholder"><FilmIcon size={24} /></div>}
          <span className="asset-dur">{it.duration.toFixed(1)}s</span>
        </div>
      );
    }
    if (it.category === 'text') {
      const p = it.preset ?? {};
      return (
        <div className="lib-thumb preset-thumb">
          <span className="preset-sample-text" style={{ color: String(p.textColor || '#fff'), fontSize: Math.min(20, Number(p.fontSize ?? 24) * 0.62) }}>
            {String(p.text || it.name).slice(0, 10)}
          </span>
        </div>
      );
    }
    const iconType = it.category === 'transition' ? 'transition' : it.category === 'animation' ? 'anim' : 'fx';
    return (
      <div className={`lib-thumb preset-thumb preset-${iconType}`}>
        {it.category === 'transition' ? <IconSparkles size={24} /> : it.category === 'animation' ? <FilmIcon size={24} /> : <FilmIcon size={24} />}
        <span className="preset-kind-label">{CATEGORY_LABELS[it.category]}</span>
      </div>
    );
  };

  return (
    <div className={`library-browser ${compact ? 'compact' : ''}`} data-testid={compact ? 'library-compact' : 'library-manager'}>
      <div className="lib-toolbar">
        {compact ? (
          <select className="lib-cat-select" value={category} onChange={(e) => setCategory(e.target.value as LibraryCategory | 'all')}>
            {Object.entries(CATEGORY_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        ) : (
          <div className="lib-cats">
            {(Object.keys(CATEGORY_LABELS) as Array<LibraryCategory | 'all'>).map((k) => (
              <button key={k} className={`lib-cat-pill ${category === k ? 'on' : ''}`} onClick={() => setCategory(k)} data-testid={`lib-cat-${k}`}>
                {CATEGORY_LABELS[k]}
              </button>
            ))}
          </div>
        )}
        <input className="lib-search" value={query} placeholder="搜索素材…" onChange={(e) => setQuery(e.target.value)} />
        <div className="lib-import-row">
          <select className="lib-cat-select" value={importMode} onChange={(e) => setImportMode(e.target.value as typeof importMode)} title="导入时的归类方式">
            <option value="auto">自动识别类型</option>
            <option value="sticker">贴纸/图片</option>
            <option value="audio">音频</option>
            <option value="video">视频</option>
          </select>
          <button className="btn btn-xs btn-primary" disabled={busy} onClick={onImport} data-testid="lib-import-btn"><IconPlus size={12} />导入</button>
          {!compact && (
            <>
              <button className="btn btn-xs btn-secondary" onClick={() => setShowNewText(!showNewText)}>新建文本预设</button>
              <button className="btn btn-xs btn-secondary" onClick={async () => { const fresh = await resetBuiltinLibrary(); setItems(fresh); showNotice('已补齐内置预设'); }}>恢复内置预设</button>
            </>
          )}
        </div>
      </div>

      {showNewText && (
        <div className="new-preset-bar glass-panel">
          <input placeholder="预设名称" value={textForm.name} onChange={(e) => setTextForm({ ...textForm, name: e.target.value })} />
          <input placeholder="默认文字" value={textForm.text} onChange={(e) => setTextForm({ ...textForm, text: e.target.value })} />
          <input type="color" value={textForm.color} onChange={(e) => setTextForm({ ...textForm, color: e.target.value })} title="文字颜色" />
          <button className="btn btn-xs btn-primary" onClick={async () => {
            await createTextPreset(textForm.name || textForm.text || '自定义文本', { text: textForm.text || textForm.name, textColor: textForm.color, fontSize: 28, duration: 3 });
            setShowNewText(false);
            await reload();
            showNotice('文本预设已保存');
          }}>保存预设</button>
        </div>
      )}

      <div className="lib-grid">
        {filtered.length === 0 && <div className="lib-empty">该分类下暂无素材，点击上方「导入」添加你自己的素材</div>}
        {filtered.map((it) => (
          <div
            key={it.id}
            className={`lib-card ${compact ? 'draggable-card' : ''}`}
            data-testid={`lib-card-${it.id}`}
            draggable={compact}
            onDragStart={compact ? (e) => setAssetDragData(e, { source: 'library', id: it.id }) : undefined}
            title={compact ? '可拖拽到右侧轨道或预览画面上' : undefined}
          >
            {renderThumb(it)}
            <div className="lib-card-body">
              {renaming?.id === it.id ? (
                <input
                  className="lib-rename-input"
                  autoFocus
                  value={renaming.value}
                  onChange={(e) => setRenaming({ id: it.id, value: e.target.value })}
                  onBlur={async () => {
                    if (renaming.value.trim()) await renameLibraryApi(it.id, renaming.value);
                    setRenaming(null);
                    await reload();
                  }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                />
              ) : (
                <div className="lib-name" title={it.name}>{it.name}</div>
              )}
              <div className="lib-meta">
                <span>{CATEGORY_LABELS[it.category]}</span>
                {it.builtin && <span className="lib-builtin">内置</span>}
              </div>
              {onUseItem ? (
                <button className="btn btn-xs btn-append btn-block" onClick={() => onUseItem(it)} data-testid={`use-lib-${it.id}`}>
                  {it.kind === 'file' ? '添加到轨道' : hasSelection ? '应用到选中片段' : '应用到主轨'}
                </button>
              ) : (
                <div className="lib-card-actions">
                  <button className="icon-btn icon-btn-sm" title="重命名" onClick={() => setRenaming({ id: it.id, value: it.name })}><IconPencil size={12} /></button>
                  {confirmId === it.id ? (
                    <div className="inline-confirm">
                      <button className="btn btn-xs btn-danger" onClick={async () => { await deleteLibraryApi(it.id); setConfirmId(null); await reload(); }}>确认删除</button>
                      <button className="btn btn-xs btn-secondary" onClick={() => setConfirmId(null)}>取消</button>
                    </div>
                  ) : (
                    <button className="icon-btn icon-btn-sm" title="从素材库删除（不影响时间轴已使用的素材）" onClick={() => setConfirmId(it.id)}><IconTrash size={12} /></button>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {previewItem && (
        <div className="modal-backdrop modal-backdrop-anim" onClick={() => setPreviewItem(null)}>
          <div className="lib-preview-modal modal-card-anim" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{previewItem.name}</h3>
              <button className="close-circle-btn" onClick={() => setPreviewItem(null)}><IconClose size={13} /></button>
            </div>
            {previewItem.assetKind === 'image'
              ? <img src={fileUrl(previewItem)} className="lib-preview-img checker" alt="" />
              : <video src={fileUrl(previewItem)} controls autoPlay className="lib-preview-video" />}
          </div>
        </div>
      )}
    </div>
  );
}
