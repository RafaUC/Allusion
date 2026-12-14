import React, { useReducer } from 'react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Observer, observer } from 'mobx-react-lite';
import { useStore } from '../contexts/StoreContext';

import { Menu, MenuButton, useContextMenu } from 'widgets/menus';
import { ClientExtraProperty } from '../entities/ExtraProperty';
import { FileExtraPropertyMenuItems } from '../containers/ContentView/menu-items';
import { useComputed } from '../hooks/mobx';
import { ExtraPropertySelector } from './ExtraPropertySelector';
import { ClientFile } from '../entities/File';
import { IComputedValue, runInAction } from 'mobx';
import { IconSet } from 'widgets/icons';
import {
  ExtraPropertyOverwrite,
  ExtraPropertyRemoval,
  ExtraPropertyUnAssign,
} from './RemovalAlert';
import { debounce } from 'common/timeout';
import { IAction } from '../containers/types';
import { ID } from 'src/api/id';
import { useGalleryInputKeydownHandler } from '../hooks/useHandleInputKeydown';
import { ExtraPropertyType, ExtraPropertyValue } from 'src/api/extraProperty';
import { createPortal } from 'react-dom';
import { Placement } from '@floating-ui/core';
import useMountState from '../hooks/useMountState';
import { MarkdownTextArea } from './MarkdownTextArea';
import { usePanelDocument } from '../contexts/PanelDocumentContext';

const PANEL_HEIGHT_ID = 'extra-properties-editor-height';

export type ExtraPropertiesCounter = IComputedValue<
  Map<ClientExtraProperty, [number, ExtraPropertyValue | undefined]>
>;

interface FileExtraPropertiesEditorProps {
  id?: string;
  file?: ClientFile;
  addButtonContainerID?: string;
  menuPlacement?: Placement;
  /** Hosted in a dock panel: the layout owns the size, so no stored height or resize. */
  fillPanel?: boolean;
}

export const FileExtraPropertiesEditor = observer(
  ({
    id,
    addButtonContainerID,
    menuPlacement,
    fillPanel = false,
  }: FileExtraPropertiesEditorProps) => {
    const { uiStore, fileStore, extraPropertyStore } = useStore();
    const [deletableExtraProperty, setDeletableExtraProperty] = useState<ClientExtraProperty>();
    const [removableExtraProperty, setRemovableExtraProperty] = useState<{
      files: ClientFile[];
      extraProperty: ClientExtraProperty;
    }>();
    const [assignableExtPropertyValue, setAssignableExtPropertyValue] = useState<{
      files: ClientFile[];
      extraProperty: ClientExtraProperty;
      value: ExtraPropertyValue;
    }>();
    const [editorState, dispatch] = useReducer(reducer, {
      editableNode: undefined,
    });

    const counter: ExtraPropertiesCounter = useComputed(() => {
      //Map of Clientstores: and a tuple of count, value
      const counter = new Map<ClientExtraProperty, [number, ExtraPropertyValue | undefined]>();
      const isMultiple = uiStore.fileSelection.size > 1;
      for (const file of uiStore.fileSelection) {
        for (const [clientExtraProperty, value] of file.extraProperties) {
          const entry = counter.get(clientExtraProperty) ?? [0, undefined];
          const [count] = entry;
          //update count and if count is bigger than one element set undefined value
          counter.set(clientExtraProperty, [count + 1, isMultiple ? undefined : value]);
        }
      }
      return counter;
    });

    // Create a copy of the selected files to ensure that callbacks
    // retain the original file selection if it changes between call and execution/confirmation.
    const files = Array.from(uiStore.fileSelection);

    const onSelect = useCallback(
      (extraProperty: ClientExtraProperty) => {
        extraPropertyStore.dispatchOnFiles(files, extraProperty, undefined, false);
      },
      [extraPropertyStore, files],
    );
    const onUpdate = useCallback(
      (extraProperty: ClientExtraProperty, value: ExtraPropertyValue) => {
        setAssignableExtPropertyValue({ files: files, extraProperty: extraProperty, value: value });
      },
      [files],
    );
    const onRemove = useCallback(
      (extraProperty: ClientExtraProperty) => {
        setRemovableExtraProperty({ files: files, extraProperty: extraProperty });
      },
      [files],
    );
    const onRename = useCallback(
      (extraProperty: ClientExtraProperty) =>
        runInAction(() => {
          let found = 0;
          if (files.length > 0) {
            for (const file of files) {
              if (file.extraProperties.has(extraProperty)) {
                found = 1;
                break;
              }
            }
          }
          if (found === 0) {
            for (const file of fileStore.fileList) {
              if (file && file.extraProperties.has(extraProperty)) {
                found = 2;
                uiStore.selectFile(file);
                break;
              }
            }
          }
          if (found === 0) {
            const firstfile = uiStore.firstFileInView;
            if (firstfile) {
              uiStore.selectFile(firstfile);
              firstfile.setExtraProperty(extraProperty, -1);
            }
          }
          dispatch(Factory.enableEditing(extraProperty.id));
        }),
      [fileStore.fileList, files, uiStore],
    );

    const extraPropertySelectorButtonID = useId();
    const extraPropertySelectorButtonMenuID = useId();
    const handleContextMenu = ExtraPropertyContextMenu({
      parentPopoverId: extraPropertySelectorButtonMenuID,
      onDeleteExtraProperty: setDeletableExtraProperty,
      onRemoveExtraProperty: onRemove,
      onRenameExtraProperty: onRename,
    });

    // Autofocus on mount
    const buttonParentRef = useRef<HTMLDivElement>(null);
    const focusButton = useRef(() => {
      requestAnimationFrame(() => requestAnimationFrame(() => buttonParentRef.current?.focus()));
    }).current;
    const [isMounted] = useMountState();
    useEffect(() => {
      if (isMounted) {
        focusButton();
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isMounted]);

    //resize
    const panelRef = useRef<HTMLDivElement>(null);
    const [storedHeight] = useState(
      fillPanel ? null : localStorage.getItem(`${PANEL_HEIGHT_ID}-${id}`),
    );
    useEffect(() => {
      if (fillPanel || !panelRef.current) {
        return;
      }
      const storeHeight = debounce((val: string) =>
        localStorage.setItem(`${PANEL_HEIGHT_ID}-${id}`, val),
      );
      const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
          if (
            mutation.type == 'attributes' &&
            mutation.attributeName === 'style' &&
            panelRef.current
          ) {
            storeHeight(panelRef.current.style.height);
          }
        });
      });
      observer.observe(panelRef.current, { attributes: true });

      return () => {
        observer.disconnect();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const [buttonPopoverUpdDep, updateButtonPopover] = useReducer((x) => x + 1, 0);

    return (
      <div
        id={id}
        ref={panelRef}
        style={fillPanel ? undefined : { height: storedHeight ?? undefined }}
        className="extra-property-editor"
      >
        {deletableExtraProperty && (
          <ExtraPropertyRemoval
            object={deletableExtraProperty}
            onClose={() => setDeletableExtraProperty(undefined)}
          />
        )}
        {removableExtraProperty && (
          <ExtraPropertyUnAssign
            object={removableExtraProperty}
            onClose={() => setRemovableExtraProperty(undefined)}
          />
        )}
        {assignableExtPropertyValue && (
          <ExtraPropertyOverwrite
            object={assignableExtPropertyValue}
            onClose={() => setAssignableExtPropertyValue(undefined)}
          />
        )}
        <PortalButtonWrapper containerId={addButtonContainerID} onPortalCreation={focusButton}>
          <div tabIndex={-1} ref={buttonParentRef}>
            <MenuButton
              icon={IconSet.PLUS}
              text=""
              tooltip="Add extra property to file"
              id={extraPropertySelectorButtonID}
              menuID={extraPropertySelectorButtonMenuID}
              placement={menuPlacement ? menuPlacement : 'left-start'}
              strategy="fixed"
              updateDependency={buttonPopoverUpdDep}
            >
              <ExtraPropertySelector
                counter={counter}
                onSelect={onSelect}
                onChange={updateButtonPopover}
                onContextMenu={handleContextMenu}
              />
            </MenuButton>
          </div>
        </PortalButtonWrapper>
        {uiStore.fileSelection.size === 0 && (
          <div>
            <i>
              <b>No files selected</b>
            </i>
          </div> // eslint-disable-line prettier/prettier
        )}
        <ExtraPropertyListEditor
          editorState={editorState}
          dispatch={dispatch}
          counter={counter}
          onUpdate={onUpdate}
          onContextMenu={handleContextMenu}
        />
      </div>
    );
  },
);

export default FileExtraPropertiesEditor;

interface PortalButtonWrapperProps {
  containerId?: string;
  children: React.ReactNode;
  onPortalCreation?: () => void;
}

export const PortalButtonWrapper = ({
  containerId,
  children,
  onPortalCreation,
}: PortalButtonWrapperProps) => {
  const [container, setContainer] = useState<HTMLElement | null | undefined>(undefined);
  // Floats portal their panels into a child window document; the toolbar slot
  // lives there, not in the main document.
  const ownerDocument = usePanelDocument();

  useEffect(() => {
    if (!containerId) {
      return;
    }
    setContainer(undefined);
    const find = () => ownerDocument.getElementById(containerId);
    const element = find();
    if (element) {
      setContainer(element);
      return;
    }
    // Fallback: observe DOM if container doesn't exist yet
    const Observer = ownerDocument.defaultView?.MutationObserver ?? MutationObserver;
    const observer = new Observer(() => {
      const found = find();
      if (found) {
        setContainer(found);
        observer.disconnect();
      }
    });
    observer.observe(ownerDocument.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [containerId, ownerDocument]);

  useEffect(() => {
    if (container && onPortalCreation) {
      requestAnimationFrame(() => {
        onPortalCreation();
      });
    }
  }, [container]); // eslint-disable-line react-hooks/exhaustive-deps

  return container === undefined && containerId ? null : container ? (
    createPortal(children, container)
  ) : (
    <>{children}</>
  );
};

interface IExtraPropertyContextMenu {
  parentPopoverId: string;
  onDeleteExtraProperty: (extraProperty: ClientExtraProperty) => void;
  onRemoveExtraProperty: (extraProperty: ClientExtraProperty) => void;
  onRenameExtraProperty: (extraProperty: ClientExtraProperty) => void;
}

const ExtraPropertyContextMenu = ({
  parentPopoverId,
  onDeleteExtraProperty,
  onRemoveExtraProperty,
  onRenameExtraProperty,
}: IExtraPropertyContextMenu) => {
  const getFocusableElement = useCallback(() => {
    return document
      .getElementById(parentPopoverId)
      ?.querySelector('input, textarea, button, a, select, [tabindex]') as HTMLElement | null;
  }, [parentPopoverId]);
  const handleMenuBlur = useCallback(
    (e: React.FocusEvent) => {
      if (!e.relatedTarget?.closest('[data-popover="true"]')) {
        const element = getFocusableElement();
        if (element && element instanceof HTMLElement) {
          element.focus();
          element.blur();
        }
      }
    },
    [getFocusableElement],
  );
  const handleMenuKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        const element = getFocusableElement();
        e.stopPropagation();
        if (element && element instanceof HTMLElement) {
          element.focus();
          element.blur();
        }
      }
    },
    [getFocusableElement],
  );
  const handleOnRemove = useCallback(
    (extraProperty: ClientExtraProperty) => {
      onRemoveExtraProperty(extraProperty);
      const element = getFocusableElement();
      if (element && element instanceof HTMLElement) {
        element.focus();
      }
    },
    [getFocusableElement, onRemoveExtraProperty],
  );
  const handleOnRename = useCallback(
    (extraProperty: ClientExtraProperty) => {
      const element = getFocusableElement();
      if (element && element instanceof HTMLElement) {
        element.focus();
      }
      onRenameExtraProperty(extraProperty);
    },
    [getFocusableElement, onRenameExtraProperty],
  );
  const handleOnDelete = useCallback(
    (extraProperty: ClientExtraProperty) => {
      onDeleteExtraProperty(extraProperty);
      const element = getFocusableElement();
      if (element && element instanceof HTMLElement) {
        element.focus();
      }
    },
    [getFocusableElement, onDeleteExtraProperty],
  );
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const divRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (activeMenuId && divRef.current) {
      divRef.current.focus();
    }
  }, [activeMenuId]);

  const show = useContextMenu();
  const handleTagContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>, extraProperty: ClientExtraProperty) => {
      event.stopPropagation();
      show(
        event.clientX,
        event.clientY,
        <div ref={divRef} onBlur={handleMenuBlur} onKeyDown={handleMenuKeyDown} tabIndex={-1}>
          <Menu>
            <FileExtraPropertyMenuItems
              extraProperty={extraProperty}
              onDelete={handleOnDelete}
              onRemove={handleOnRemove}
              onRename={handleOnRename}
            />
          </Menu>
        </div>,
      );
      setActiveMenuId(extraProperty.id);
    },
    [show, handleMenuBlur, handleMenuKeyDown, handleOnDelete, handleOnRemove, handleOnRename],
  );

  return handleTagContextMenu;
};

const compareByExtraPropertyName = (
  a: [ClientExtraProperty, [number, ExtraPropertyValue | undefined]],
  b: [ClientExtraProperty, [number, ExtraPropertyValue | undefined]],
) => {
  return a[0].name.localeCompare(b[0].name);
};

interface ExtraPropertyListEditorProps {
  editorState: State;
  dispatch: React.Dispatch<Action>;
  counter: ExtraPropertiesCounter;
  onUpdate: (extraProperty: ClientExtraProperty, value: ExtraPropertyValue) => void;
  onContextMenu?: (e: React.MouseEvent<HTMLElement>, extraProperty: ClientExtraProperty) => void;
}

const ExtraPropertyListEditor = observer(
  ({ editorState, dispatch, counter, onUpdate, onContextMenu }: ExtraPropertyListEditorProps) => {
    const { uiStore, fileStore } = useStore();
    const extraProperties = Array.from(counter.get()).sort(compareByExtraPropertyName);
    const selectionSize = uiStore.fileSelection.size;
    const filteredCount = fileStore.numFilteredFiles;
    const isAllFilesSelected = uiStore.isAllFilesSelected && selectionSize !== filteredCount;
    const handleKeyDown = useGalleryInputKeydownHandler();
    const handleRename = useCallback(
      (extraProperty: ClientExtraProperty) => dispatch(Factory.enableEditing(extraProperty.id)),
      [dispatch],
    );
    const onUpdateName = useRef(() => {
      dispatch(Factory.disableEditing());
    }).current;
    return (
      <div className="extra-property-list-editor">
        {extraProperties.map(([extraProperty, [count, val]]) => (
          <ExtraPropertyListOption
            key={extraProperty.id}
            extraProperty={extraProperty}
            count={
              selectionSize > 1
                ? `${isAllFilesSelected ? '?' : count}/${
                    isAllFilesSelected ? filteredCount : selectionSize
                  }`
                : ''
            }
            value={val}
            onUpdate={onUpdate}
            isEditingName={editorState.editableNode === extraProperty.id}
            onUpdateName={onUpdateName}
            handleRename={handleRename}
            onContextMenu={onContextMenu}
            handleKeyDown={handleKeyDown}
          />
        ))}
      </div>
    );
  },
);

interface IExtraPropertyListOptionProps {
  extraProperty: ClientExtraProperty;
  count: string | number;
  value?: ExtraPropertyValue;
  isEditingName: boolean;
  onUpdate: (extraProperty: ClientExtraProperty, value: ExtraPropertyValue) => void;
  onUpdateName: (target: EventTarget & HTMLInputElement) => void;
  handleRename: (extraProperty: ClientExtraProperty) => void;
  onContextMenu?: (e: React.MouseEvent<HTMLElement>, extraProperty: ClientExtraProperty) => void;
  handleKeyDown: (e: React.KeyboardEvent) => void;
}

const ExtraPropertyListOption = observer(
  ({
    extraProperty,
    count,
    value,
    onUpdate,
    isEditingName,
    onUpdateName,
    handleRename,
    onContextMenu,
    handleKeyDown,
  }: IExtraPropertyListOptionProps) => {
    return (
      <div
        className="extra-property-list-option"
        onContextMenu={
          onContextMenu !== undefined ? (e) => onContextMenu(e, extraProperty) : undefined
        }
      >
        <div className="extra-property-name">
          <div className="label-container" onDoubleClick={() => handleRename(extraProperty)}>
            <Label
              text={extraProperty.name}
              setText={extraProperty.rename}
              isEditing={isEditingName}
              onSubmit={onUpdateName}
              tooltip={`${extraProperty.name} (${extraProperty.type})`}
            />
            <div className="count-hint">{count}</div>
          </div>
        </div>
        <div className="extra-property-value">
          <ExtraPropertyInput
            extraProperty={extraProperty}
            onKeyDown={handleKeyDown}
            onUpdate={onUpdate}
            value={value}
          />
        </div>
      </div>
    );
  },
);

type ExtraPropertyHandler<T extends ExtraPropertyValue> = {
  isValid: (val: string) => boolean;
  parse: (val: string) => T;
  format: (val?: ExtraPropertyValue) => string;
  inputType: string;
  shouldUpdate: (val: T) => boolean;
};

const typeHandlers: Record<ExtraPropertyType, ExtraPropertyHandler<any>> = {
  [ExtraPropertyType.number]: {
    isValid: (val: string) => /^\d*\.?\d*$/.test(val),
    parse: (val: string) => (val === '' ? 0 : parseFloat(val)),
    format: (val) => (typeof val === 'number' ? val.toString() : ''),
    inputType: 'number',
    shouldUpdate: (val: number) => val < 100000000,
  },
  [ExtraPropertyType.text]: {
    isValid: (_: string) => true, // eslint-disable-line @typescript-eslint/no-unused-vars
    parse: (val: string) => val,
    format: (val) => (typeof val === 'string' ? val : ''),
    inputType: 'text',
    shouldUpdate: (_: string) => true, // eslint-disable-line @typescript-eslint/no-unused-vars
  },
};

interface ExtraPropertyInputProps {
  extraProperty: ClientExtraProperty;
  value?: ExtraPropertyValue;
  onUpdate: (extraProperty: ClientExtraProperty, value: ExtraPropertyValue) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
}

const ExtraPropertyInput = ({
  extraProperty,
  value,
  onUpdate,
  onKeyDown,
}: ExtraPropertyInputProps) => {
  const { uiStore } = useStore();

  const handler = typeHandlers[extraProperty.type];
  const [inputValue, setInputValue] = useState(handler.format(value));

  useEffect(() => {
    setInputValue(handler.format(value));
  }, [handler, value]);

  // The debounced callback captures the file selection from the render that created it.
  // Leave pending calls untouched so they still apply if the selection changes meanwhile.
  const debounceOnUpdate = useMemo(() => debounce(onUpdate, 500), [onUpdate]);

  const handleSave = useCallback(
    (val: string) => {
      if (!handler.isValid(val)) {
        return;
      }
      const parsed = handler.parse(val);
      if (handler.shouldUpdate(parsed)) {
        setInputValue(val);
        debounceOnUpdate(extraProperty, parsed);
      }
    },
    [debounceOnUpdate, extraProperty, handler],
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<any>) => {
      const val = e.target.value;
      handleSave(val);
    },
    [handleSave],
  );

  return extraProperty.type === ExtraPropertyType.text ? (
    <Observer>
      {() => (
        <MarkdownTextArea
          sizeId={extraProperty.id}
          value={inputValue}
          onSave={handleSave}
          onKeyDown={onKeyDown}
          onChange={handleChange}
          rows={2}
          zoom={uiStore.markdownFieldZoomFactor}
        />
      )}
    </Observer>
  ) : (
    <input
      type={handler.inputType}
      value={inputValue}
      onChange={handleChange}
      onKeyDown={onKeyDown}
      className="input"
      data-tooltip={inputValue}
    />
  );
};

interface ILabelProps {
  text: string;
  setText: (value: string) => void;
  isEditing: boolean;
  onSubmit: (target: EventTarget & HTMLInputElement) => void;
  tooltip?: string;
}

const Label = (props: ILabelProps) => {
  const divRef = useRef<HTMLDivElement | null>(null);
  const [inputWidth, setInputWidth] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!props.isEditing && divRef.current) {
      const width = divRef.current.offsetWidth;
      setInputWidth(width);
    }
  }, [props.isEditing]);

  return props.isEditing ? (
    <input
      className="input"
      autoFocus
      type="text"
      defaultValue={props.text}
      style={{
        width: inputWidth ? `calc(${inputWidth}px + 1ch)` : undefined,
      }}
      onBlur={(e) => {
        const value = e.currentTarget.value.trim();
        if (value.length > 0) {
          props.setText(value);
        }
        props.onSubmit(e.currentTarget);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        const value = e.currentTarget.value.trim();
        if (e.key === 'Enter' && value.length > 0) {
          props.setText(value);
          props.onSubmit(e.currentTarget);
        } else if (e.key === 'Escape') {
          props.onSubmit(e.currentTarget); // cancel with escape
        }
      }}
      onFocus={(e) => e.target.select()}
      onClick={(e) => e.stopPropagation()}
    />
  ) : (
    <div ref={divRef} className="extra-property-label" data-tooltip={props.tooltip}>
      {props.text}
    </div>
  );
};

const enum Flag {
  EnableEditing,
  DisableEditing,
}

type Action = IAction<Flag.EnableEditing, ID> | IAction<Flag.DisableEditing, undefined>;

const Factory = {
  enableEditing: (data: ID): Action => ({
    flag: Flag.EnableEditing,
    data,
  }),
  disableEditing: (): Action => ({
    flag: Flag.DisableEditing,
    data: undefined,
  }),
};

type State = {
  editableNode: ID | undefined;
};

export function reducer(state: State, action: Action): State {
  switch (action.flag) {
    case Flag.EnableEditing:
      return {
        ...state,
        editableNode: action.data,
      };

    case Flag.DisableEditing:
      return {
        ...state,
        editableNode: action.data,
      };

    default:
      return state;
  }
}
