import { VirtualElement, autoPlacement, offset, shift, size } from '@floating-ui/core';
import { useFloating } from '@floating-ui/react-dom';
import { DIALOG_MAIN_OWNER } from 'common/dialogWindow';
import { IS_DEV } from 'common/process';
import { runInAction } from 'mobx';
import { Observer } from 'mobx-react-lite';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MarkdownRenderer } from 'src/frontend/components/MarkdownRenderer';
import { TEST_MARKDOWN_TEXT } from 'src/frontend/components/MarkdownTest';
import { useStore } from 'src/frontend/contexts/StoreContext';
import {
  hideRemoteTooltip,
  isRemoteTooltipHovered,
  setRemoteTooltipCloseHandler,
  showRemoteTooltip,
  waitForRemoteTooltipLeave,
} from 'src/frontend/layout/remoteTooltip';
import { RendererMessenger } from 'src/ipc/renderer';
import { TooltipType } from 'widgets/utility';
import { getMarkdownTooltipLimits } from './tooltipSizing';
import { usePanelWindow } from 'src/frontend/windows/DockFloatWindows';

const DEBUG_TOOLTIP_AT_CURSOR = (false as boolean) && IS_DEV;

/** Caps for plain-text tooltips; markdown keeps the historical 70vw x 80vh. */
const TOOLTIP_TEXT_MAX_WIDTH = 520;
const TOOLTIP_TEXT_MAX_HEIGHT = 420;

export const TooltipLayer = ({ document }: { document: Document }) => {
  const virtualElement = useRef<VirtualElement>({
    getBoundingClientRect: () => new DOMRect(),
    contextElement: null,
  });
  const kindRef = useRef<TooltipType | undefined>('text');
  const { x, y, reference, floating, strategy, update, refs } = useFloating({
    middleware: [
      offset({ mainAxis: 4, crossAxis: 4 }),
      size({
        apply({ availableWidth, availableHeight, elements }) {
          const ownerWindow = document.defaultView ?? window;
          const viewWidth = ownerWindow.innerWidth;
          const viewHeight = ownerWindow.innerHeight;
          if (kindRef.current?.startsWith('markdown')) {
            const limits = getMarkdownTooltipLimits(document);
            // Markdown limits: up to the configured viewport factors capped by
            // their absolute maximum (default min(70vw, 1100px) /
            // min(80vh, 800px)), respecting the space around the anchor.
            const maxWidthLimit = Math.min(viewWidth * limits.width.factor, limits.width.maxPx);
            const maxHeightLimit = Math.min(viewHeight * limits.height.factor, limits.height.maxPx);
            const maxWidth = Math.min(
              maxWidthLimit,
              Math.max(viewWidth * 0.49, availableWidth - 4),
            );
            const maxHeight = Math.min(
              maxHeightLimit,
              Math.max(viewHeight * 0.49, availableHeight - 4),
            );
            elements.floating.style.maxWidth = `${Math.max(160, maxWidth)}px`;
            elements.floating.style.maxHeight = `${Math.max(120, maxHeight)}px`;
          } else {
            const capWidth = Math.min(TOOLTIP_TEXT_MAX_WIDTH, viewWidth * 0.6);
            const capHeight = Math.min(TOOLTIP_TEXT_MAX_HEIGHT, viewHeight * 0.6);
            elements.floating.style.maxWidth = `${Math.max(
              80,
              Math.min(capWidth, availableWidth - 4),
            )}px`;
            elements.floating.style.maxHeight = `${Math.max(
              60,
              Math.min(capHeight, availableHeight - 4),
            )}px`;
          }
        },
      }),
      autoPlacement(),
      shift({ boundary: document.body, crossAxis: true, padding: 4 }),
    ],
  });
  const { uiStore, layoutStore } = useStore();
  const windowToken = usePanelWindow();
  const [isOpen, setIsOpen] = useState(false);
  const [content, setContent] = useState('');
  const [kind, setKind] = useState<TooltipType | undefined>('text');
  const [title, setTitle] = useState('');
  const [canPromote, setCanPromote] = useState(false);
  const [remoteActive, setRemoteActive] = useState(false);
  const contentElRef = useRef<HTMLDivElement | null>(null);
  const isOpenRef = useRef(isOpen);
  const contentRef = useRef('');
  const titleRef = useRef('');
  const timerID = useRef<number>();
  const graceID = useRef<number>();
  /** Anchor whose tooltip is currently visible (or being shown). */
  const visibleTargetRef = useRef<HTMLElement | null>(null);
  const visibleKindRef = useRef<TooltipType | undefined>(undefined);
  /** Target waiting for the 500 ms open delay. */
  const pendingTargetRef = useRef<HTMLElement | null>(null);
  const remoteIdRef = useRef<number | null>(null);
  const remoteWaitCancelRef = useRef<(() => void) | null>(null);
  isOpenRef.current = isOpen;

  const closeTooltip = useCallback(() => {
    window.clearTimeout(timerID.current);
    timerID.current = undefined;
    window.clearTimeout(graceID.current);
    graceID.current = undefined;
    remoteWaitCancelRef.current?.();
    remoteWaitCancelRef.current = null;
    pendingTargetRef.current = null;
    visibleTargetRef.current = null;
    visibleKindRef.current = undefined;
    isOpenRef.current = false;
    setIsOpen(false);
    virtualElement.current.contextElement = null;
    setCanPromote(false);
  }, []);

  useEffect(() => {
    reference(virtualElement.current);

    if (DEBUG_TOOLTIP_AT_CURSOR) {
      contentRef.current = TEST_MARKDOWN_TEXT;
      kindRef.current = 'markdown';
      setContent(TEST_MARKDOWN_TEXT);
      setKind('markdown');
      return registerCursorTooltipDebug({
        document,
        virtualElement,
        open: () => setIsOpen(true),
        update,
      });
    }

    const clearOpenTimer = () => {
      window.clearTimeout(timerID.current);
      timerID.current = undefined;
    };
    const clearGraceTimer = () => {
      window.clearTimeout(graceID.current);
      graceID.current = undefined;
      remoteWaitCancelRef.current?.();
      remoteWaitCancelRef.current = null;
    };
    // Matches the original lifecycle exactly: only the full `markdown` tooltip
    // type gets the 500 ms grace and accepts pointer movement into the tooltip;
    // `markdown-minimal` and text tooltips disappear almost immediately.
    const graceTimeFor = (kind: TooltipType | undefined) => (kind === 'markdown' ? 500 : 10);

    const scheduleOpen = (target: HTMLElement) => {
      clearOpenTimer();
      pendingTargetRef.current = target;
      timerID.current = window.setTimeout(() => {
        timerID.current = undefined;
        if (pendingTargetRef.current !== target) {
          return;
        }
        pendingTargetRef.current = null;
        clearGraceTimer();
        setContent(contentRef.current);
        setKind(kindRef.current);
        setTitle(titleRef.current);
        visibleKindRef.current = kindRef.current;
        visibleTargetRef.current = target;
        isOpenRef.current = true;
        setIsOpen(true);
        requestAnimationFrame(() => {
          update();
          requestAnimationFrame(update);
        });
      }, 500);
    };

    const scheduleHide = (anchor: HTMLElement | null, graceTime: number) => {
      if (graceID.current !== undefined || remoteWaitCancelRef.current !== null) {
        return;
      }
      const finishHide = () => {
        isOpenRef.current = false;
        visibleTargetRef.current = null;
        visibleKindRef.current = undefined;
        setIsOpen(false);
        if (virtualElement.current.contextElement === anchor) {
          // The pointer left without entering another target: clear the anchor
          // and any pending open so the next hover starts a fresh lifecycle.
          virtualElement.current.contextElement = null;
          clearOpenTimer();
          pendingTargetRef.current = null;
        }
      };
      graceID.current = window.setTimeout(() => {
        graceID.current = undefined;
        const remoteId = remoteIdRef.current;
        if (remoteId !== null && isRemoteTooltipHovered(remoteId)) {
          // The markdown tooltip is being read/selected in the main-window
          // fallback; wait until the pointer leaves that surface.
          const cancelWait = waitForRemoteTooltipLeave(remoteId, () => {
            remoteWaitCancelRef.current = null;
            if (!isOpenRef.current || remoteIdRef.current !== remoteId) {
              return;
            }
            finishHide();
          });
          if (cancelWait !== null) {
            remoteWaitCancelRef.current = cancelWait;
          }
          return;
        }
        finishHide();
      }, graceTime);
    };

    const handleShow = (e: MouseEvent | FocusEvent) => {
      const target = (e.target as HTMLElement).closest('[data-tooltip]') as HTMLElement | null;
      const isInsideNormalMarkdown =
        refs.floating.current?.contains(e.target as Node) &&
        (e.target as HTMLElement).closest('.markdown-container') &&
        !(e.target as HTMLElement).closest('.markdown-minimal'); // check if not contains .markdown-minimal
      if (isInsideNormalMarkdown) {
        clearGraceTimer();
        clearOpenTimer();
        pendingTargetRef.current = null;
        return;
      }
      if (target == null || !('dataset' in target) || !(target.dataset as any)['tooltip']) {
        return;
      }
      const nextContent = target.dataset['tooltip'] ?? '';
      const nextKind = target.dataset['tooltipType'] as TooltipType | undefined;
      const nextTitle =
        target.dataset['tooltipTitle'] ||
        target.getAttribute('aria-label') ||
        (target.innerText || target.textContent || '').trim().split('\n')[0].slice(0, 80) ||
        'Details';
      const contentChanged =
        nextContent !== contentRef.current ||
        nextKind !== kindRef.current ||
        nextTitle !== titleRef.current;
      if (contentChanged) {
        contentRef.current = nextContent;
        kindRef.current = nextKind;
        titleRef.current = nextTitle;
      }
      const previousTarget = virtualElement.current.contextElement;
      const boundingRect = target.getBoundingClientRect();
      virtualElement.current.getBoundingClientRect = () => boundingRect;
      virtualElement.current.contextElement = target;

      if (isOpenRef.current && visibleTargetRef.current === target) {
        // Still on the same anchor: keep it open and only refresh the content
        // if it changed meanwhile.
        clearGraceTimer();
        clearOpenTimer();
        pendingTargetRef.current = null;
        if (contentChanged) {
          visibleKindRef.current = nextKind;
          setContent(nextContent);
          setKind(nextKind);
          setTitle(nextTitle);
        }
        return;
      }

      if (isOpenRef.current) {
        // Moving from one target to another: let the visible tooltip close
        // through the normal hide grace, then wait the full 500 ms open delay
        // before presenting the new target's tooltip.
        if (graceID.current === undefined && visibleTargetRef.current !== null) {
          scheduleHide(visibleTargetRef.current, graceTimeFor(visibleKindRef.current));
        }
        scheduleOpen(target);
      } else {
        clearGraceTimer();
        if (previousTarget !== target || timerID.current === undefined) {
          scheduleOpen(target);
        } else {
          // Same pending target; keep its running open delay.
          pendingTargetRef.current = target;
        }
      }
    };

    const handleHide = (e: MouseEvent | FocusEvent) => {
      const relatedTarget = e.relatedTarget as Node | null;
      const activeAnchor = isOpenRef.current
        ? visibleTargetRef.current
        : virtualElement.current.contextElement;
      const isInsideTarget =
        relatedTarget !== null && activeAnchor?.contains(relatedTarget) === true;
      const isInsideMarkdownTooltip =
        relatedTarget !== null &&
        isOpenRef.current &&
        visibleKindRef.current === 'markdown' &&
        refs.floating.current?.contains(relatedTarget) === true;
      // Moving inside the anchor or into a markdown tooltip cancels the grace.
      if (isInsideTarget || isInsideMarkdownTooltip) {
        clearGraceTimer();
        return;
      }
      if (!isOpenRef.current) {
        // Pointer left before the open delay elapsed: cancel the pending open
        // and clear the anchor so hovering it again starts a fresh lifecycle.
        clearOpenTimer();
        pendingTargetRef.current = null;
        clearGraceTimer();
        virtualElement.current.contextElement = null;
        return;
      }
      // If the pointer left a newly hovered (pending) target while the old
      // tooltip is still closing, cancel that pending open right away.
      const pendingTarget = virtualElement.current.contextElement;
      if (pendingTarget !== null && pendingTarget !== visibleTargetRef.current) {
        const leftPendingTarget = relatedTarget === null || !pendingTarget.contains(relatedTarget);
        if (leftPendingTarget) {
          clearOpenTimer();
          pendingTargetRef.current = null;
          virtualElement.current.contextElement = null;
        }
      }
      if (visibleTargetRef.current !== null) {
        scheduleHide(visibleTargetRef.current, graceTimeFor(visibleKindRef.current));
      }
    };

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeTooltip();
      }
    };

    document.addEventListener('mouseover', handleShow, true);
    document.addEventListener('mouseout', handleHide, true);
    document.addEventListener('focus', handleShow, true);
    document.addEventListener('blur', handleHide, true);
    document.addEventListener('keydown', handleEscape, true);
    document.addEventListener('dragstart', handleHide, true);

    return () => {
      document.removeEventListener('mouseover', handleShow, true);
      document.removeEventListener('mouseout', handleHide, true);
      document.removeEventListener('focus', handleShow, true);
      document.removeEventListener('blur', handleHide, true);
      document.removeEventListener('keydown', handleEscape, true);
      document.removeEventListener('dragstart', handleHide, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document, update, reference, closeTooltip]);

  // Keep placement in sync when the content changes while the tooltip is open.
  useLayoutEffect(() => {
    if (isOpen) {
      update();
    }
  }, [isOpen, content, kind, update]);

  useEffect(() => {
    if (!isOpen) {
      setCanPromote(false);
      return;
    }
    if (!kind?.startsWith('markdown')) {
      setCanPromote(false);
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
        const overflows =
          el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
        setCanPromote((previous) => (previous === overflows ? previous : overflows));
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
  }, [isOpen, content, kind, document]);

  // Fallback for a markdown tooltip anchored in a floating panel: if it does
  // not fit inside the panel's own window, present it in the larger main
  // window overlay instead. The float TooltipLayer keeps lifecycle ownership.
  const remoteEligible =
    isOpen &&
    canPromote &&
    kind?.startsWith('markdown') === true &&
    document !== window.document &&
    document.body.classList.contains('dock-float-doc') &&
    windowToken !== DIALOG_MAIN_OWNER;

  useEffect(() => {
    if (!remoteEligible) {
      return;
    }
    const floatRecord = runInAction(() => {
      const record = layoutStore.floatingPanels.find((entry) => entry.id === windowToken);
      return record ? { bounds: { ...record.bounds } } : null;
    });
    if (floatRecord === null) {
      return;
    }
    let cancelled = false;
    let shownId: number | null = null;
    void RendererMessenger.getDockFloatMainBounds()
      .then((main) => {
        if (cancelled) {
          return;
        }
        const mainZoom = main.zoom > 0 ? main.zoom : 1;
        if (main.bounds.width <= 0 || main.bounds.height <= 0) {
          return;
        }
        const panelRect = {
          x: (floatRecord.bounds.x - main.bounds.x) / mainZoom,
          y: (floatRecord.bounds.y - main.bounds.y) / mainZoom,
          width: floatRecord.bounds.width / mainZoom,
          height: floatRecord.bounds.height / mainZoom,
        };
        shownId = showRemoteTooltip({
          content,
          kind,
          title,
          panelRect,
        });
        remoteIdRef.current = shownId;
        setRemoteTooltipCloseHandler(shownId, closeTooltip);
        setRemoteActive(true);
      })
      .catch(() => {
        // Keep the local tooltip (with its overflow footer) if the main-window
        // bounds cannot be resolved.
      });
    return () => {
      cancelled = true;
      if (shownId !== null) {
        setRemoteTooltipCloseHandler(shownId, null);
        if (remoteIdRef.current === shownId) {
          remoteIdRef.current = null;
        }
        hideRemoteTooltip(shownId);
        setRemoteActive(false);
      }
    };
  }, [remoteEligible, content, kind, title, windowToken, document, layoutStore, closeTooltip]);

  const handlePromote = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      uiStore.openMarkdownDetail(content, title || 'Details');
      closeTooltip();
    },
    [closeTooltip, content, title, uiStore],
  );

  return (
    <div
      ref={floating}
      className={`tooltip-surface${remoteActive ? ' tooltip-surface--rendered-remotely' : ''}`}
      style={{
        position: strategy,
        top: 0,
        left: 0,
        transform: `translate(${Math.round(x ?? 0.0)}px,${Math.round(y ?? 0.0)}px)`,
      }}
      role="tooltip"
      data-popover
      data-open={isOpen}
      data-tooltip-kind={kind}
    >
      <div ref={contentElRef} className="tooltip-content">
        {kind?.startsWith('markdown') ? (
          <Observer>
            {() => (
              <MarkdownRenderer
                className={kind}
                content={content}
                zoom={uiStore.markdownTooltipZoomFactor}
              />
            )}
          </Observer>
        ) : (
          content
        )}
      </div>
      {canPromote && kind?.startsWith('markdown') && (
        <div className="tooltip-promote-footer">
          <button
            type="button"
            className="btn-minimal tooltip-promote-button"
            aria-label="Open full view"
            onClick={handlePromote}
          >
            Open full view
          </button>
        </div>
      )}
    </div>
  );
};

type CursorTooltipDebugOptions = {
  document: Document;
  virtualElement: React.MutableRefObject<VirtualElement>;
  open: () => void;
  update: () => void;
};

function registerCursorTooltipDebug({
  document,
  virtualElement,
  open,
  update,
}: CursorTooltipDebugOptions) {
  let rafID: number | undefined;
  const showUpdate = () => {
    if (rafID !== undefined) {
      window.cancelAnimationFrame(rafID);
    }
    rafID = requestAnimationFrame(() => {
      open();
      update();
    });
  };
  const handleMouseMove = (event: MouseEvent) => {
    const target = event.target instanceof HTMLElement ? event.target : document.body;
    const cursorRect = DOMRect.fromRect({
      x: event.clientX,
      y: event.clientY,
      width: 1,
      height: 1,
    });

    virtualElement.current.getBoundingClientRect = () => cursorRect;
    virtualElement.current.contextElement = target;
    showUpdate();
  };

  document.addEventListener('mousemove', handleMouseMove, true);
  return () => document.removeEventListener('mousemove', handleMouseMove, true);
}
