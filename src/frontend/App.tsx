import React, { useEffect } from 'react';
import { observer } from 'mobx-react-lite';

import { useStore } from './contexts/StoreContext';

import ErrorBoundary from './containers/ErrorBoundary';
import HelpCenter from './containers/HelpCenter';

import MainWindowDialogs from './containers/MainWindowDialogs';
import { ProtocolBanner } from './components/ProtocolBanner';
import Settings from './containers/Settings';

import { useWorkerListener } from './image/ThumbnailGeneration';
import WindowTitlebar from './containers/WindowTitlebar';
import { DropContextProvider } from './contexts/DropContext';
import Main from './containers/Main';
import About from './containers/About';
import { CustomThemeProvider } from './hooks/useCustomTheme';
import { useClipboardImporter } from './hooks/useClipboardImporter';
import { subscribeWindowKeyDown } from './windows/documentBridge';

const PLATFORM = process.platform;

const App = observer(() => {
  const { uiStore } = useStore();

  // Listen to responses of Web Workers
  useWorkerListener();
  useClipboardImporter(uiStore);

  useEffect(() => {
    // Global shortcuts also apply to keys pressed inside floating panel windows.
    return subscribeWindowKeyDown(uiStore.processGlobalShortCuts);
  }, [uiStore.processGlobalShortCuts]);

  return (
    <CustomThemeProvider>
      <DropContextProvider>
        <div
          data-os={PLATFORM}
          data-fullscreen={uiStore.isFullScreen}
          data-writable={uiStore.isWritable ? 'true' : 'false'}
          id="layout-container"
          className={`${uiStore.theme} scrollbar-${uiStore.scrollbarsStyle} ${
            uiStore.isWritable ? 'is-writable' : 'is-read-only'
          }`}
        >
          {!uiStore.isFullScreen && <WindowTitlebar />}

          <ProtocolBanner />

          <ErrorBoundary>
            <Main />

            <Settings />

            <HelpCenter />

            <About />

            <MainWindowDialogs />
          </ErrorBoundary>
        </div>
      </DropContextProvider>
    </CustomThemeProvider>
  );
});

export default App;
