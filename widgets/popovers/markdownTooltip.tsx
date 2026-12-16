import React, { useEffect, useState } from 'react';

/**
 * Tracks whether markdown tooltip content overflows its clipped container.
 *
 * `revision` re-subscribes the observers when the rendered markdown changes;
 * `document` keeps observation and font loading in the document that owns the
 * surface (a float window or the main window).
 */
export function useMarkdownOverflow(
  contentElRef: React.RefObject<HTMLDivElement | null>,
  active: boolean,
  document: Document,
  revision: string,
): boolean {
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    if (!active) {
      setOverflows(false);
      return;
    }
    const element = contentElRef.current;
    if (element === null) {
      return;
    }
    const ownerWindow = document.defaultView ?? window;
    let cancelled = false;
    let frame = 0;

    const measure = () => {
      if (cancelled) {
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (cancelled || contentElRef.current === null) {
          return;
        }
        const el = contentElRef.current;
        const next = el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
        setOverflows((previous) => (previous === next ? previous : next));
      });
    };

    measure();
    const resizeObserver = new ownerWindow.ResizeObserver(measure);
    resizeObserver.observe(element);
    const inner = element.firstElementChild;
    if (inner !== null) {
      resizeObserver.observe(inner);
    }
    const mutationObserver = new ownerWindow.MutationObserver(measure);
    mutationObserver.observe(element, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
    element.addEventListener('load', measure, true);
    ownerWindow.addEventListener('resize', measure);
    document.fonts.ready.then(() => {
      if (!cancelled) {
        measure();
      }
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      element.removeEventListener('load', measure, true);
      ownerWindow.removeEventListener('resize', measure);
    };
  }, [active, contentElRef, document, revision]);

  return overflows;
}

export const TooltipPromoteFooter = ({
  onPromote,
}: {
  onPromote: React.MouseEventHandler<HTMLButtonElement>;
}) => (
  <div className="tooltip-promote-footer">
    <button
      type="button"
      className="btn-minimal tooltip-promote-button"
      aria-label="Open full view"
      onClick={onPromote}
    >
      Open full view
    </button>
  </div>
);
