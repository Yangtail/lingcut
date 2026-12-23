import type { ProjectDoc } from './types';
import { endOf } from './types';

export type SnapPointType = 'timeline-start' | 'playhead' | 'item-start' | 'item-end';

export interface SnapPoint {
  time: number;
  type: SnapPointType;
}

export const STICKY_RELEASE = 1.5;
const SNAP_WEIGHT: Partial<Record<SnapPointType, number>> = { playhead: 1.3, 'timeline-start': 1.3 };

export function collectSnapPoints(doc: ProjectDoc, playheadSec: number, excludeIds: Iterable<string> = []): SnapPoint[] {
  const excluded = new Set(excludeIds);
  const pts: SnapPoint[] = [{ time: 0, type: 'timeline-start' }];
  if (Number.isFinite(playheadSec)) pts.push({ time: playheadSec, type: 'playhead' });
  for (const it of doc.items) {
    if (excluded.has(it.id)) continue;
    pts.push({ time: it.start, type: 'item-start' });
    pts.push({ time: endOf(it), type: 'item-end' });
  }
  return pts;
}

const radiusFor = (type: SnapPointType, thresholdSec: number): number =>
  Math.max(0, thresholdSec) * (SNAP_WEIGHT[type] ?? 1);

export interface SnapHold {
  time: number;
  type: SnapPointType;
  edgeIndex: number;
}

export function resolveSnap(
  points: SnapPoint[],
  edges: number[],
  thresholdSec: number,
  hold?: SnapHold | null,
): { delta: number; snapAt: number | null; hold: SnapHold | null } {
  if (hold) {
    const held = points.find((p) => Math.abs(p.time - hold.time) < 1e-6);
    const probeEdge = edges[hold.edgeIndex] ?? edges[0];
    if (held && probeEdge !== undefined) {
      const r = radiusFor(hold.type, thresholdSec) * STICKY_RELEASE;
      if (Math.abs(probeEdge - hold.time) <= r) {
        const delta = hold.time - probeEdge;
        return { delta, snapAt: hold.time, hold: { time: hold.time, type: hold.type, edgeIndex: hold.edgeIndex } };
      }
    }
  }
  let best: { delta: number; point: SnapPoint; edgeIndex: number; score: number } | null = null;
  edges.forEach((edge, edgeIndex) => {
    for (const point of points) {
      const radius = radiusFor(point.type, thresholdSec);
      if (radius <= 0) continue;
      const dist = Math.abs(edge - point.time);
      if (dist > radius) continue;
      const score = dist / radius;
      if (!best || score < best.score - 1e-6) {
        best = { delta: point.time - edge, point, edgeIndex, score };
      }
    }
  });
  if (!best) return { delta: 0, snapAt: null, hold: null };
  const b = best as { delta: number; point: SnapPoint; edgeIndex: number };
  return {
    delta: b.delta,
    snapAt: b.point.time,
    hold: { time: b.point.time, type: b.point.type, edgeIndex: b.edgeIndex },
  };
}
