import type { IconSet } from 'widgets/icons';
import { PANEL_CAPABILITIES, PanelIds, type PanelCapabilities, type PanelId } from './panelIds';
import { createDefaultLayout } from './tree';
import type { DockNode } from './types';

interface PanelMetadata {
  title: string;
  icon: keyof typeof IconSet;
  capabilities: PanelCapabilities;
  /** Container ids from the default root to the panel's leaf. */
  defaultLocation: readonly string[];
}

//prettier-ignore
const PANEL_LABELS: Record<PanelId, { title: string; icon: keyof typeof IconSet }> = {
  content:                        { title: 'Content',                      icon: 'MEDIA' },
  locations:                      { title: 'Locations',                    icon: 'FOLDER_CLOSE' },
  tags:                           { title: 'Tags',                         icon: 'TAG_LINE' },
  'saved-searches':               { title: 'Saved Searches',               icon: 'SEARCH' },
  inspector:                      { title: 'Inspector',                    icon: 'INFO' },
  'file-tags-editor':             { title: 'File Tags Editor',             icon: 'TAG_LINE' },
  'file-extra-properties-editor': { title: 'Extra File Properties Editor', icon: 'OUTLINER4' },
  'file-info':                    { title: 'File Info',                    icon: 'META_INFO_2' },
};

function findDefaultLocation(node: DockNode, panelId: PanelId): string[] | undefined {
  if (node.kind === 'tab-group') {
    return node.tabs.includes(panelId) ? [node.id] : undefined;
  }
  for (const child of node.children) {
    const path = findDefaultLocation(child, panelId);
    if (path) {
      return [node.id, ...path];
    }
  }
  return undefined;
}

const defaultRoot = createDefaultLayout().root;

/** Metadata stays separate from panel components so menus do not import the application tree. */
export const PANEL_METADATA = {} as Record<PanelId, PanelMetadata>;
for (const id of PanelIds) {
  const defaultLocation = findDefaultLocation(defaultRoot, id);
  if (!defaultLocation) {
    throw new Error(`Missing default location for panel: ${id}`);
  }
  PANEL_METADATA[id] = {
    ...PANEL_LABELS[id],
    capabilities: PANEL_CAPABILITIES[id],
    defaultLocation,
  };
}
