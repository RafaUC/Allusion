import { observer } from 'mobx-react-lite';
import React from 'react';

import { useStore } from '../contexts/StoreContext';

export const ProtocolBanner = observer(() => {
  const { uiStore } = useStore();
  if (!uiStore.isProtocolBannerVisible && uiStore.isWritable) {
    return null;
  }
  const message =
    uiStore.protocolNotice ||
    'The library is temporarily read-only while another Allusion window or external tool saves changes. Editing resumes automatically.';
  return (
    <div className="protocol-banner is-info" role="status" aria-live="polite">
      {message}
    </div>
  );
});
