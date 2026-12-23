import { useState } from 'react';

interface SplitterProps {
  orientation: 'vertical' | 'horizontal';
  onResize: (deltaPx: number) => void;
}

export function Splitter({ orientation, onResize }: SplitterProps) {
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = orientation === 'vertical' ? e.clientX : e.clientY;
    let last = start;
    setDragging(true);

    const move = (ev: PointerEvent) => {
      const pos = orientation === 'vertical' ? ev.clientX : ev.clientY;
      const delta = pos - last;
      last = pos;
      onResize(delta);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragging(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <>
      <div
        className={`splitter splitter-${orientation} ${dragging ? 'dragging' : ''}`}
        onPointerDown={onPointerDown}
        role="separator"
        aria-orientation={orientation}
      />
      {dragging && (
        <div className="splitter-overlay" style={{ cursor: orientation === 'vertical' ? 'col-resize' : 'row-resize' }} />
      )}
    </>
  );
}
