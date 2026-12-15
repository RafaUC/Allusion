import { Observer, observer } from 'mobx-react-lite';
import React from 'react';
import { IconSet } from 'widgets';
import { Dialog } from 'widgets/popovers';

import { useStore } from '../contexts/StoreContext';
import { MarkdownRenderer } from './MarkdownRenderer';

/**
 * Tier 3 detail surface promoted from a tooltip/popover: an explicit-intent,
 * scrollable markdown view hosted in the owning window's dialog (same owner
 * as the anchor, never the main window by default). Escape and the dialog
 * close button return to the anchor through the standard dialog lifecycle.
 */
export const MarkdownDetailDialog = observer(() => {
  const { uiStore } = useStore();
  const detail = uiStore.markdownDetail;
  const isOpen = detail !== undefined;

  return (
    <Dialog
      open={isOpen}
      title={detail?.title || 'Details'}
      icon={IconSet.INFO}
      describedby="markdown-detail-content"
      onCancel={uiStore.closeMarkdownDetail}
      className="markdown-detail-dialog"
    >
      {detail !== undefined && (
        <div id="markdown-detail-content" className="markdown-detail-content">
          <Observer>
            {() => (
              <MarkdownRenderer content={detail.content} zoom={uiStore.markdownDialogZoomFactor} />
            )}
          </Observer>
        </div>
      )}
    </Dialog>
  );
});

export default MarkdownDetailDialog;
