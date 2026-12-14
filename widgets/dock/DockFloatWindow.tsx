import React, { useCallback } from 'react';
import { IconSet } from 'widgets/icons';
import { cx } from 'widgets/utility';
import type { DockPanelRenderProps } from './DockRoot';

/**
 * Panel chrome of a floating panel.
 *
 * A float is a borderless OS window owned by the main renderer (Task 4.2);
 * this component is portalled into its document and renders the same tab
 * strip, close affordance and mounted tab panels a docked leaf uses, so the
 * float looks and behaves like a dock panel. There is no dock button: the
 * header drag re-docks the float (Task 4.3).
 *
 * The tab strip here intentionally does not reuse `DockTabs` yet: that
 * component requires the dock drag/render context, which does not exist inside
 * a separate window document. Task 4.3 introduces the cross-window drag handle
 * and will unify the chrome.
 */
export interface DockFloatWindowController {
  /** Activates one tab of the float. */
  activateTab(panelId: string): void;
  /** Closes one tab; the last tab closes the float. */
  closeTab(panelId: string): void;
  /** Closes the whole float (header close button). */
  closeFloat(): void;
}

export interface DockFloatWindowProps {
  float: {
    id: string;
    panelIds: readonly string[];
    activePanelId: string;
  };
  /** Display labels keyed by panel id; falls back to the raw id. */
  panelLabels?: Readonly<Record<string, string>>;
  capabilities: {
    canClose(panelId: string): boolean;
  };
  /** Renders one panel's body; same renderer the dock tree uses. */
  renderPanel: (props: DockPanelRenderProps) => React.ReactNode;
  controller: DockFloatWindowController;
}

export const DockFloatWindow = ({
  float,
  panelLabels,
  capabilities,
  renderPanel,
  controller,
}: DockFloatWindowProps) => {
  const activePanelId = float.panelIds.includes(float.activePanelId)
    ? float.activePanelId
    : float.panelIds[0];

  const handleActivate = useCallback(
    (panelId: string) => controller.activateTab(panelId),
    [controller],
  );
  const handleCloseTab = useCallback(
    (panelId: string) => controller.closeTab(panelId),
    [controller],
  );
  const handleCloseFloat = useCallback(() => controller.closeFloat(), [controller]);

  return (
    <div className={cx('dock-float-window', 'dock-tab-group')} data-dock-float={float.id}>
      <div
        className={cx('dock-float-window__header', 'dock-tabs')}
        role="tablist"
        aria-label="Floating panels"
      >
        <div className="dock-tabs__viewport">
          {float.panelIds.map((panelId) => {
            const label = panelLabels?.[panelId] ?? panelId;
            const isActive = panelId === activePanelId;
            return (
              <div
                key={panelId}
                className={cx('dock-tab', isActive && 'dock-tab--active')}
                role="presentation"
                data-dock-tab-id={panelId}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  className="dock-tab__button"
                  title={label}
                  onClick={() => handleActivate(panelId)}
                >
                  <span className="dock-tab__label">{label}</span>
                </button>
                {capabilities.canClose(panelId) && (
                  <button
                    type="button"
                    className="dock-tab__close"
                    aria-label={`Close ${label} tab`}
                    title={`Close ${label}`}
                    onClick={() => handleCloseTab(panelId)}
                  >
                    {IconSet.CLOSE}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <div className="dock-float-window__actions">
          <button
            type="button"
            className="dock-tab__close"
            aria-label="Close floating panel"
            title="Close floating panel"
            onClick={handleCloseFloat}
          >
            {IconSet.CLOSE}
          </button>
        </div>
      </div>
      <div className="dock-tab-group__content dock-float-window__body">
        {float.panelIds.map((panelId) => (
          <div
            key={panelId}
            className={cx('dock-tab-panel', panelId === activePanelId && 'dock-tab-panel--active')}
          >
            {renderPanel({ panelId, isActive: panelId === activePanelId })}
          </div>
        ))}
      </div>
    </div>
  );
};

DockFloatWindow.displayName = 'DockFloatWindow';
