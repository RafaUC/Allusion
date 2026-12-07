import React, { useRef } from 'react';
import type { DockAxis } from '../../src/frontend/layout/types';

interface Props {
  axis: DockAxis;
  onResize: (deltaPx: number) => void;
}

export const DockResizeHandle: React.FC<Props> = ({ axis, onResize }) => {
  const dragRef = useRef<{ pointerId: number; last: number } | null>(null);

  return (
    <div
      className={['dock-resize-handle', `dock-resize-handle--${axis}`].join(' ')}
      role="separator"
      aria-orientation={axis === 'horizontal' ? 'vertical' : 'horizontal'}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) {
          return;
        }
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        dragRef.current = {
          pointerId: e.pointerId,
          last: axis === 'horizontal' ? e.clientX : e.clientY,
        };
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) {
          return;
        }
        const current = axis === 'horizontal' ? e.clientX : e.clientY;
        const delta = current - drag.last;
        drag.last = current;
        if (delta !== 0) {
          onResize(delta);
        }
      }}
      onPointerUp={(e) => {
        if (dragRef.current?.pointerId === e.pointerId) {
          dragRef.current = null;
        }
      }}
      onPointerCancel={(e) => {
        if (dragRef.current?.pointerId === e.pointerId) {
          dragRef.current = null;
        }
      }}
      onKeyDown={(e) => {
        const step = 16;
        if (axis === 'horizontal' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          onResize(e.key === 'ArrowRight' ? step : -step);
        }
        if (axis === 'vertical' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          onResize(e.key === 'ArrowDown' ? step : -step);
        }
      }}
      data-dock-resize-handle
    />
  );
};
