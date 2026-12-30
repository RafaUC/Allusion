import React from 'react';
import { observer } from 'mobx-react-lite';

import { IconSet, KeyCombo } from 'widgets';
import { MenuButton, MenuCheckboxItem, MenuDivider, MenuItem, MenuSubItem } from 'widgets/menus';
import { RendererMessenger } from 'src/ipc/renderer';
import { useStore } from 'src/frontend/contexts/StoreContext';
import { BASE_PANEL_ID, PANEL_METADATA, PanelIds, type PanelId } from '../AppLayout/panelIds';

const TOGGLEABLE_PANEL_IDS: readonly PanelId[] = PanelIds.filter((id) => id !== BASE_PANEL_ID);

const SecondaryCommands = observer(
  ({
    isToolbarEditing = false,
    onToggleToolbarEditing,
  }: {
    isToolbarEditing?: boolean;
    onToggleToolbarEditing?: () => void;
  }) => {
    const { uiStore, layoutStore } = useStore();
    return (
      <MenuButton
        icon={IconSet.MORE}
        text="More"
        tooltip="See more"
        id="__secondary-menu"
        menuID="__secondary-menu-options"
      >
        {onToggleToolbarEditing && (
          <>
            <MenuItem
              icon={IconSet.EDIT}
              onClick={onToggleToolbarEditing}
              text={isToolbarEditing ? 'Finish rearranging toolbar' : 'Rearrange toolbar'}
            />
            <MenuSubItem text="Panels" icon={IconSet.MENU_HAMBURGER}>
              {TOGGLEABLE_PANEL_IDS.map((panelId) => (
                <MenuCheckboxItem
                  key={panelId}
                  checked={layoutStore.isPanelVisible(panelId)}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (panelId === 'inspector') {
                      layoutStore.toggleInspectorVisibility();
                    } else {
                      layoutStore.togglePanel(panelId);
                    }
                  }}
                  text={PANEL_METADATA[panelId].title}
                />
              ))}
            </MenuSubItem>
            <MenuDivider />
          </>
        )}
        <MenuItem
          icon={IconSet.SEARCH_EXTENDED}
          onClick={() => uiStore.toggleAdvancedSearch()}
          text="Advanced Search"
          accelerator={<KeyCombo combo={uiStore.hotkeyMap.advancedSearch} />}
        />
        <MenuItem
          icon={IconSet.HELPCENTER}
          onClick={uiStore.toggleHelpCenter}
          text="Help Center"
          accelerator={<KeyCombo combo={uiStore.hotkeyMap.toggleHelpCenter} />}
        />
        <MenuItem
          icon={IconSet.SETTINGS}
          onClick={uiStore.toggleSettings}
          text="Settings"
          accelerator={<KeyCombo combo={uiStore.hotkeyMap.toggleSettings} />}
        />
        <MenuItem
          icon={IconSet.RELOAD}
          onClick={RendererMessenger.checkForUpdates}
          text="Check for updates"
        />
        <MenuItem icon={IconSet.LOGO} onClick={uiStore.toggleAbout} text="About" />
      </MenuButton>
    );
  },
);

export default SecondaryCommands;
