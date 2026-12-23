import type { ProjectDoc } from './types';
import { applyActions } from './reducer';
import type { Action } from './actions';

export interface History {
  past: ProjectDoc[];
  present: ProjectDoc;
  future: ProjectDoc[];
  gesture: 'open' | 'pushed' | null;
}

export const HISTORY_LIMIT = 100;

export function initHistory(doc: ProjectDoc): History {
  return { past: [], present: doc, future: [], gesture: null };
}

export function beginGesture(h: History): History {
  return h.gesture ? h : { ...h, gesture: 'open' };
}

export function endGesture(h: History): History {
  return h.gesture ? { ...h, gesture: null } : h;
}

export function commitActions(h: History, actions: Action[]): History {
  if (!actions.length) return h;
  const next = applyActions(h.present, actions);
  if (next === h.present) return h;
  if (h.gesture === 'pushed') {
    return { ...h, present: next, future: [] };
  }
  const past = [...h.past, h.present].slice(-HISTORY_LIMIT);
  return { past, present: next, future: [], gesture: h.gesture ? 'pushed' : null };
}

export function undoHistory(h: History): History {
  if (!h.past.length) return h;
  const previous = h.past[h.past.length - 1];
  return { past: h.past.slice(0, -1), present: previous, future: [h.present, ...h.future], gesture: null };
}

export function redoHistory(h: History): History {
  if (!h.future.length) return h;
  const next = h.future[0];
  const past = [...h.past, h.present].slice(-HISTORY_LIMIT);
  return { past, present: next, future: h.future.slice(1), gesture: null };
}
