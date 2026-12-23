import type { ReactNode } from 'react';
import { IconChevronDown, IconChevronRight, IconChevronUp } from './Icons';

interface SideRailProps {
  label: string;
  hint?: string;
  onExpand: () => void;
  testId?: string;
  icon?: ReactNode;
}

/** 收拢后的侧边窄栏：始终可见，点击窄条或箭头即可重新展开 */
export function CollapsedSideRail({ label, hint, onExpand, testId, icon }: SideRailProps) {
  return (
    <button
      type="button"
      className="collapsed-side-rail"
      onClick={onExpand}
      title={hint || `展开${label}`}
      aria-label={`展开${label}`}
      data-testid={testId}
    >
      <span className="csr-arrow"><IconChevronRight size={15} /></span>
      {icon && <span className="csr-icon">{icon}</span>}
      <span className="csr-text">{label}</span>
    </button>
  );
}

interface HBarProps {
  label: string;
  detail?: string;
  direction: 'up' | 'down';
  onExpand: () => void;
  testId?: string;
}

/** 收拢后的横向细条：点击即可展开 */
export function CollapsedHBar({ label, detail, direction, onExpand, testId }: HBarProps) {
  return (
    <button
      type="button"
      className="collapsed-h-bar"
      onClick={onExpand}
      title={`展开${label}`}
      aria-label={`展开${label}`}
      data-testid={testId}
    >
      <span className="chb-arrow">
        {direction === 'up' ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
      </span>
      <span className="chb-label">{label}</span>
      {detail && <span className="chb-detail">{detail}</span>}
      <span className="chb-tip">点击展开</span>
    </button>
  );
}
