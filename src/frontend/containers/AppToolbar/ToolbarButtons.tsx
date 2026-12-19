import { observer } from 'mobx-react-lite';
import React from 'react';
import { useStore } from 'src/frontend/contexts/StoreContext';
import { IconSet } from 'widgets/icons';
import { ToolbarButton } from 'widgets/toolbar';
import { PANEL_METADATA, PanelId } from '../AppLayout/panelIds';

/**
 * Presence toggle for a registry panel. Layout presence is the only source of
 * truth, so the button stays valid after the panel is moved, tabbed or floated.
 */
export const PanelToggleButton = observer(({ panelId }: { panelId: PanelId }) => {
  const { layoutStore } = useStore();
  const { title, icon } = PANEL_METADATA[panelId];
  return (
    <ToolbarButton
      id={`${panelId}-toggle`}
      icon={IconSet[icon]}
      onClick={() =>
        panelId === 'inspector'
          ? layoutStore.toggleInspectorVisibility()
          : layoutStore.togglePanel(panelId)
      }
      checked={layoutStore.isPanelVisible(panelId)}
      text={`Toggle ${title}`}
      tooltip={`Toggle the ${title} panel`}
    />
  );
});
