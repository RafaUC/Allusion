import { observer } from 'mobx-react-lite';
import React from 'react';
import { TooltipLayer } from 'widgets/popovers';
import { useStore } from './contexts/StoreContext';
import DockTestPanel from './components/DockTestPanel';

const Overlay = observer(({ document = window.document }: { document?: Document }) => {
  const { uiStore } = useStore();

  return (
    <div className={`${uiStore.theme} scrollbar-classic`}>
      <TooltipLayer document={document} />
      <DockTestPanel />
    </div>
  );
});

export default Overlay;
