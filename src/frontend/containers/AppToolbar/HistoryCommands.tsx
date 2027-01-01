import { observer } from 'mobx-react-lite';
import React from 'react';

import { IconSet } from 'widgets';
import { MenuButton, MenuRadioItem } from 'widgets/menus';
import { ToolbarButton } from 'widgets/toolbar';
import { useStore } from '../../contexts/StoreContext';

export const HistoryCommands = observer(() => {
  const { historyStore } = useStore();
  const { canGoBack, canGoForward, newestFirstEntries, activeEntryId } = historyStore;

  return (
    <div className="history-commands">
      <ToolbarButton
        icon={IconSet.ARROW_LEFT}
        text="Back"
        tooltip="Go back in search history"
        onClick={historyStore.goBack}
        disabled={!canGoBack}
      />
      <MenuButton
        id="__history-menu"
        menuID="__history-options"
        icon={IconSet.HISTORY}
        text="History"
        tooltip="Search history"
        disabled={newestFirstEntries.length === 0}
      >
        {newestFirstEntries.map((entry) => (
          <MenuRadioItem
            key={entry.id}
            text={entry.label || 'Untitled view'}
            checked={entry.id === activeEntryId}
            onClick={() => void historyStore.goToEntry(entry.id)}
          />
        ))}
      </MenuButton>
      <ToolbarButton
        icon={IconSet.ARROW_RIGHT}
        text="Forward"
        tooltip="Go forward in search history"
        onClick={historyStore.goForward}
        disabled={!canGoForward}
      />
    </div>
  );
});
