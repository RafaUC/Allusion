import React from 'react';
import { observer } from 'mobx-react-lite';

import { IconSet, KeyCombo } from 'widgets';
import { MenuButton, MenuCheckboxItem, MenuDivider, MenuItem, MenuSubItem } from 'widgets/menus';
import { RendererMessenger } from 'src/ipc/renderer';
import { useDialogOwner } from 'src/frontend/contexts/DialogOwnerContext';
import { useStore } from 'src/frontend/contexts/StoreContext';
import {
  TOGGLEABLE_TOOLBAR_ITEM_IDS,
  TOOLBAR_ITEM_LABELS,
} from 'src/frontend/containers/AppToolbar/toolbarLayout';

const SecondaryCommands = observer(
  ({
    isToolbarEditing = false,
    onToggleToolbarEditing,
  }: {
    isToolbarEditing?: boolean;
    onToggleToolbarEditing?: () => void;
  }) => {
    const { uiStore, layoutStore } = useStore();
    const ownerToken = useDialogOwner();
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
            <MenuSubItem text="Toolbar items" icon={IconSet.MENU_HAMBURGER}>
              {TOGGLEABLE_TOOLBAR_ITEM_IDS.map((id) => (
                <MenuCheckboxItem
                  key={id}
                  checked={layoutStore.isToolbarItemVisible(id)}
                  onClick={(event) => {
                    event.stopPropagation();
                    layoutStore.toggleToolbarItemVisibility(id);
                  }}
                  text={TOOLBAR_ITEM_LABELS[id]}
                />
              ))}
            </MenuSubItem>
            <MenuDivider />
          </>
        )}
        <MenuItem
          icon={IconSet.SEARCH_EXTENDED}
          onClick={() => uiStore.toggleAdvancedSearch(ownerToken)}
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
