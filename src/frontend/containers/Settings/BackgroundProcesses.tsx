import { chromeExtensionUrl, firefoxExtensionUrl } from 'common/config';
import { observer } from 'mobx-react-lite';
import React, { useId, useState } from 'react';
import ExternalLink from 'src/frontend/components/ExternalLink';
import { ExtraPropertySelector } from 'src/frontend/components/ExtraPropertySelector';
import { RendererMessenger } from 'src/ipc/renderer';
import { IconButton, IconSet, Toggle } from 'widgets';
import { MenuButton } from 'widgets/menus';
import { Callout } from 'widgets/notifications';
import { useStore } from '../../contexts/StoreContext';
import FileInput from 'src/frontend/components/FileInput';
import { useGalleryInputKeydownHandler } from 'src/frontend/hooks/useHandleInputKeydown';
import UiStore from 'src/frontend/stores/UiStore';

export const BackgroundProcesses = observer(() => {
  const { uiStore, locationStore } = useStore();

  const importDirectory = uiStore.importDirectory;
  const browseImportDirectory = async ([newDir]: [string, ...string[]]) => {
    if (locationStore.locationList.some((loc) => newDir.startsWith(loc.path))) {
      await RendererMessenger.setClipServerImportLocation(newDir);
      uiStore.setImportDirectory(newDir);
    } else {
      alert('Please choose a location or any of its subfolders.');
      return;
    }
  };

  const [isRunInBackground, setRunInBackground] = useState(RendererMessenger.isRunningInBackground);
  const toggleRunInBackground = (value: boolean) => {
    setRunInBackground(value);
    RendererMessenger.setRunInBackground({ isRunInBackground: value });
  };

  const [isClipEnabled, setClipServerEnabled] = useState(RendererMessenger.isClipServerEnabled);
  const toggleClipServer = (value: boolean) => {
    setClipServerEnabled(value);
    RendererMessenger.setClipServerEnabled({ isClipServerRunning: value });
  };

  return (
    <>
      <TaggingServiceConfig />
      <h3>Browser Extension</h3>
      <Callout icon={IconSet.INFO}>
        You need to install the browser extension before either in the{' '}
        <ExternalLink url={chromeExtensionUrl}>Chrome Web Store</ExternalLink> or{' '}
        <ExternalLink url={firefoxExtensionUrl}>Firefox Browser Add-Ons</ExternalLink>.
      </Callout>
      <Callout icon={IconSet.INFO}>
        To keep the browser extension working even when Allusion is closed, you must enable the Run
        in background option.
      </Callout>
      <Callout icon={IconSet.INFO}>
        For the browser extension to work, choose a download folder that is in one of your locations
        already added to Allusion.
      </Callout>
      <Toggle
        checked={isClipEnabled}
        onChange={
          isClipEnabled || importDirectory
            ? toggleClipServer
            : () => alert('Please choose a download directory first.')
        }
      >
        Run browser extension
      </Toggle>
      <br />
      <br />
      <Toggle checked={isRunInBackground} onChange={toggleRunInBackground}>
        Run in background
      </Toggle>
      <div className="filepicker">
        <FileInput
          className="btn-minimal filepicker-input"
          options={{
            properties: ['openDirectory'],
            defaultPath: importDirectory,
          }}
          onChange={browseImportDirectory}
        >
          Change...
        </FileInput>
        <h4 className="filepicker-label">Download Directory</h4>
        <div className="filepicker-path">{uiStore.importDirectory || 'Not set'}</div>
      </div>
      <br />
      <br />
    </>
  );
});

const TaggingServiceConfig = observer(() => {
  const { taggingServiceURL, setTaggingServiceURL } = useStore().uiStore;
  const prehost = 'http://localhost';

  const posthost = taggingServiceURL.startsWith(prehost)
    ? taggingServiceURL.slice(prehost.length)
    : '';

  const handleKeyDown = useGalleryInputKeydownHandler();

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    //use URL for validations
    let newPosthost = e.target.value.replace(prehost, '');
    const url = new URL(newPosthost, prehost);
    //Remove any hostname if present when pasting the full URL.
    newPosthost = (url.pathname + url.search + url.hash).replace('/', '');
    if (newPosthost && !newPosthost.startsWith(':') && !newPosthost.startsWith('/')) {
      newPosthost = '/' + newPosthost;
    }
    setTaggingServiceURL(prehost + newPosthost);
  };

  // Custom and minimalistic implementation inspired/based on cmeka's implementation: https://github.com/cmeka/OneFolder/commit/b0d7e12
  return (
    <>
      <h3>Local Tagging Service API URL</h3>
      <Callout icon={IconSet.INFO}>
        A tagging service such as{' '}
        <ExternalLink url="https://github.com/cmeka/media-tag-service">
          media-tag-service
        </ExternalLink>{' '}
        or any custom tagging endpoint must be running.
      </Callout>
      <Callout icon={IconSet.INFO}>
        <div style={{ overflowY: 'auto', height: '240px' }}>
          {'The endpoint must accept a JSON request with the format:'}
          <pre>{'{ "file": "<absolute_path>" }'}</pre>
          {
            'When extra properties are selected below, the request also includes an optional "extraProperties" array of existing property definitions:'
          }
          <pre>
            {'{'}
            <br />
            {'  "file": "<absolute_path>",'}
            <br />
            {'  "extraProperties": ['}
            <br />
            {'    { "id": "<property_id>", "name": "<name>", "type": "text" | "number" },'}
            <br />
            {'    ... etc.'}
            <br />
            {'  ]'}
            <br />
            {'}'}
          </pre>
          {'and respond with a JSON in the format:'}
          <pre>
            {'{'}
            <br />
            {'  "tags": ['}
            <br />
            {'    { "name": "<tag1_name>" },'}
            <br />
            {'    { "name": "<tag2_name>" },'}
            <br />
            {'    ... etc.'}
            <br />
            {'  ],'}
            <br />
            {'  "extraProperties": {'}
            <br />
            {'    "<property_id>": "<text or number value>"'}
            <br />
            {'  }'}
            <br />
            {'}'}
          </pre>
          {
            'The response "extraProperties" map is optional and keyed by offered property id; an omitted id means no proposal. Older services that ignore the request field and return only "tags" keep working.'
          }
        </div>
      </Callout>

      <div className="split-input-wrapper input">
        <span style={{ color: 'var(--text-color-muted)' }}>{prehost}</span>
        <input
          type="text"
          className="flex-1 border p-1"
          value={posthost}
          onKeyDown={handleKeyDown}
          onChange={handleChange}
        />
      </div>
      <br />
      <TaggingServiceParallelRequests />
      <br />
      <TaggingServiceExtraProperties />
      <br />
    </>
  );
});

const TaggingServiceExtraProperties = observer(() => {
  const { uiStore, extraPropertyStore } = useStore();
  const addButtonId = useId();
  const addButtonMenuId = useId();

  const selectedProperties = uiStore.taggingServiceExtraPropertyIds.flatMap((id) => {
    const property = extraPropertyStore.get(id);
    return property !== undefined ? [property] : [];
  });

  return (
    <>
      <h3>Tagging Service Extra Properties</h3>
      <Callout icon={IconSet.INFO}>
        Choose extra properties the tagging service may propose values for. Only the selected
        property definitions are sent with each request; the service returns optional values keyed
        by their ids.
      </Callout>
      <div className="vstack">
        <div>
          <MenuButton
            id={addButtonId}
            menuID={addButtonMenuId}
            icon={IconSet.PLUS}
            text="Add Extra Property"
            tooltip="Add an extra property for the tagging service"
            placement="bottom-start"
            strategy="fixed"
          >
            <ExtraPropertySelector
              onSelect={(extraProperty) => uiStore.addTaggingServiceExtraProperty(extraProperty.id)}
            />
          </MenuButton>
        </div>
        {selectedProperties.length === 0 ? (
          <span style={{ color: 'var(--text-color-muted)' }}>No extra properties selected.</span>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {selectedProperties.map((property) => (
              <li
                key={property.id}
                className="hstack"
                style={{ alignItems: 'center', justifyContent: 'space-between' }}
              >
                <span>
                  {property.name}{' '}
                  <span style={{ color: 'var(--text-color-muted)' }}>({property.type})</span>
                </span>
                <IconButton
                  icon={IconSet.CLOSE}
                  text={`Remove ${property.name}`}
                  onClick={() => uiStore.removeTaggingServiceExtraProperty(property.id)}
                />
              </li>
            ))}
          </ul>
        )}
        <br />
        <label>
          Extra Property Value Conflict Policy
          <select
            value={uiStore.taggingServiceOverwriteExtraProperties ? 'overwrite' : 'keep'}
            onChange={(event) =>
              uiStore.setTaggingServiceOverwriteExtraProperties(event.target.value === 'overwrite')
            }
          >
            <option value="keep">Keep existing values</option>
            <option value="overwrite">Overwrite existing values</option>
          </select>
        </label>
        <span>
          Keep existing values only fills extra properties that are currently absent on a file and
          never overwrites manually entered values.
        </span>
      </div>
      <br />
    </>
  );
});

const TaggingServiceParallelRequests = observer(() => {
  const { uiStore } = useStore();

  const handleChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const value = Number(event.target.value);
    uiStore.setTaggingServiceParallelRequests(value);
  };

  return (
    <label>
      Number of Tagging Requests in Parallel
      <select value={uiStore.taggingServiceParallelRequests} onChange={handleChange}>
        {[...Array(UiStore.MAX_TAGGING_SERVICE_PARALLEL_REQUESTS)].map((_, i) => (
          <option key={i + 1} value={i + 1}>
            {i + 1}
          </option>
        ))}
      </select>
    </label>
  );
});
