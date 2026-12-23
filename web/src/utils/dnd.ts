export const ASSET_DND_MIME = 'application/x-lingcut-asset';

export interface AssetDragPayload {
  source: 'draft' | 'library';
  id: string;
}

export function setAssetDragData(e: React.DragEvent, payload: AssetDragPayload) {
  e.dataTransfer.setData(ASSET_DND_MIME, JSON.stringify(payload));
  e.dataTransfer.effectAllowed = 'copy';
}

export function hasAssetDragData(e: { dataTransfer: DataTransfer | null }): boolean {
  if (!e.dataTransfer) return false;
  return Array.from(e.dataTransfer.types || []).includes(ASSET_DND_MIME);
}

export function readAssetDragData(e: React.DragEvent): AssetDragPayload | null {
  try {
    const raw = e.dataTransfer.getData(ASSET_DND_MIME);
    if (!raw) return null;
    return JSON.parse(raw) as AssetDragPayload;
  } catch {
    return null;
  }
}
