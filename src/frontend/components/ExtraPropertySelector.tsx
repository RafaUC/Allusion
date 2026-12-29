import React, {
  ForwardedRef,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ClientExtraProperty } from '../entities/ExtraProperty';
import { Grid, GridCell, Row, RowSeparator, useGridFocus } from 'widgets/combobox/Grid';
import { observer } from 'mobx-react-lite';
import { useStore } from '../contexts/StoreContext';
import { computed } from 'mobx';
import { IconSet } from 'widgets/icons';
import { debounce } from 'common/timeout';
import { useGalleryInputKeydownHandler } from '../hooks/useHandleInputKeydown';
import { ExtraPropertiesCounter } from './FileExtraPropertiesEditor';
import { ExtraPropertyType } from 'src/api/extraProperty';
import type { ID } from 'src/api/id';

interface IExtraPropertySelectorProps {
  counter?: ExtraPropertiesCounter;
  onSelect: (item: ClientExtraProperty) => void;
  onChange?: () => void;
  disabled?: boolean;
  groupOnly?: boolean;
  onContextMenu?: (e: React.MouseEvent<HTMLElement>, extraProperty: ClientExtraProperty) => void;
  editingExtraPropertyId?: ID;
  onRenameExtraProperty?: (extraProperty: ClientExtraProperty, name: string) => void;
  onFinishRenameExtraProperty?: () => void;
}

export function filterExtraPropertiesForSelector(
  extraProperties: readonly ClientExtraProperty[],
  inputText: string,
  groupOnly: boolean,
): readonly ClientExtraProperty[] {
  const textLower = inputText.toLowerCase();
  return extraProperties.filter((extraProperty) => {
    if (groupOnly && !extraProperty.isGroup) {
      return false;
    }
    return inputText.length === 0 || extraProperty.name.toLowerCase().includes(textLower);
  });
}

export function prioritizeExtraPropertiesForSelector(
  extraProperties: readonly ClientExtraProperty[],
  prioritizedExtraProperties: readonly ClientExtraProperty[],
): readonly ClientExtraProperty[] {
  const prioritized = new Set(prioritizedExtraProperties);
  return extraProperties
    .map((extraProperty, index) => ({ extraProperty, index }))
    .sort((a, b) => {
      const aPriority = prioritized.has(a.extraProperty) ? 1 : 0;
      const bPriority = prioritized.has(b.extraProperty) ? 1 : 0;
      if (aPriority !== bPriority) {
        return bPriority - aPriority;
      }
      return a.index - b.index;
    })
    .map(({ extraProperty }) => extraProperty);
}

export const ExtraPropertySelector = (props: IExtraPropertySelectorProps) => {
  const gridId = useId();
  const tagSelectorID = useId();
  const {
    counter,
    onSelect,
    onContextMenu,
    onChange,
    groupOnly = false,
    editingExtraPropertyId,
    onRenameExtraProperty,
    onFinishRenameExtraProperty,
  } = props;
  const [inputText, setInputText] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);

  const handleInput = useRef((e: React.ChangeEvent<HTMLInputElement>) => {
    onChange?.();
    setInputText(e.target.value);
  }).current;

  const gridRef = useRef<HTMLDivElement>(null);
  const [activeDescendant, handleGridFocus] = useGridFocus(gridRef);

  const resetTextBox = useRef(() => {
    setInputText('');
    inputRef.current?.focus();
  }).current;

  const baseHandleKeyDown = useGalleryInputKeydownHandler();
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setInputText('');
      } else {
        baseHandleKeyDown(e);
      }
      handleGridFocus(e);
    },
    [baseHandleKeyDown, handleGridFocus],
  );

  const handleBlur = useRef((e: React.FocusEvent<HTMLDivElement>) => {
    // If anything is blurred, and the new focus is not the input nor the flyout, close the flyout
    // Duck typing: an option in a float panel belongs to another realm, so `instanceof` fails.
    const related = e.relatedTarget as HTMLElement | null;
    const isFocusingOption =
      typeof related?.matches === 'function' && related.matches('div[role="row"]');
    if (isFocusingOption || e.relatedTarget === inputRef.current) {
      return;
    }
    setInputText('');
  }).current;

  const handleBackgroundClick = useCallback(() => inputRef.current?.focus(), []);

  // Remember the height when panel is resized
  const panelRef = useRef<HTMLDivElement>(null);
  const [storedHeight] = useState(localStorage.getItem('extra-property-selector-height'));
  useEffect(() => {
    if (!panelRef.current) {
      return;
    }
    const storeHeight = debounce((val: string) =>
      localStorage.setItem('extra-property-selector-height', val),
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
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={panelRef}
      id={tagSelectorID}
      role="combobox"
      className="extra-property-selector-pane"
      aria-expanded="true"
      aria-haspopup="grid"
      aria-owns={gridId}
      style={{ height: storedHeight ?? undefined }}
      onClick={handleBackgroundClick}
      onBlur={handleBlur}
    >
      <input
        //disabled={disabled}
        autoFocus
        role="menuitem"
        type="text"
        className={'input'}
        spellCheck={false}
        value={inputText}
        aria-autocomplete="list"
        onChange={handleInput}
        onKeyDown={handleKeyDown}
        aria-controls={gridId}
        aria-activedescendant={activeDescendant}
        ref={inputRef}
      />
      <ExtraPropertyList
        counter={counter}
        ref={gridRef}
        id={gridId}
        inputText={inputText}
        resetTextBox={resetTextBox}
        onSelect={onSelect}
        onContextMenu={onContextMenu}
        groupOnly={groupOnly}
        editingExtraPropertyId={editingExtraPropertyId}
        onRenameExtraProperty={onRenameExtraProperty}
        onFinishRenameExtraProperty={onFinishRenameExtraProperty}
      />
    </div>
  );
};

interface ExtraPropertyListProps {
  id: string;
  counter?: ExtraPropertiesCounter;
  inputText: string;
  resetTextBox: () => void;
  onSelect: (extraProperty: ClientExtraProperty) => void;
  groupOnly?: boolean;
  onContextMenu?: (e: React.MouseEvent<HTMLElement>, ExtraProperty: ClientExtraProperty) => void;
  editingExtraPropertyId?: ID;
  onRenameExtraProperty?: (extraProperty: ClientExtraProperty, name: string) => void;
  onFinishRenameExtraProperty?: () => void;
}

const ExtraPropertyList = observer(
  React.forwardRef(function MatchingTagsList(
    {
      id,
      counter,
      inputText,
      resetTextBox,
      onSelect,
      onContextMenu,
      groupOnly = false,
      editingExtraPropertyId,
      onRenameExtraProperty,
      onFinishRenameExtraProperty,
    }: ExtraPropertyListProps,
    ref: ForwardedRef<HTMLDivElement>,
  ) {
    const { extraPropertyStore, uiStore } = useStore();

    const matches = useMemo(
      () =>
        computed(() => {
          const filtered = filterExtraPropertiesForSelector(
            extraPropertyStore.extraPropertiesList,
            inputText,
            groupOnly,
          );
          const prioritized: ClientExtraProperty[] = [];

          if (counter !== undefined) {
            for (const [extraProperty, [count]] of counter.get()) {
              if (count > 0) {
                prioritized.push(extraProperty);
              }
            }
          }

          const activeFile = uiStore.firstSelectedFile;
          if (activeFile !== undefined) {
            for (const extraProperty of activeFile.extraProperties.keys()) {
              if (!groupOnly || extraProperty.isGroup) {
                if (!prioritized.includes(extraProperty)) {
                  prioritized.push(extraProperty);
                }
              }
            }
          }

          return prioritizeExtraPropertiesForSelector(filtered, prioritized);
        }),
      [inputText, extraPropertyStore, groupOnly, counter, uiStore],
    ).get();

    return (
      <Grid ref={ref} id={id} multiselectable>
        {matches.map((extraProperty) => {
          const isInCounter =
            counter !== undefined ? (counter.get().get(extraProperty)?.[0] ?? 0) > 0 : false;
          const isOnActiveFile =
            uiStore.firstSelectedFile?.extraProperties.has(extraProperty) ?? false;
          const selected = isInCounter || (isOnActiveFile && (!groupOnly || extraProperty.isGroup));
          const extraPropCount = counter?.get()?.get(extraProperty)?.[0] ?? 0;
          const hint = extraPropCount > 1 ? extraPropCount.toString() : '';
          return (
            <ExtraPropertyOption
              key={extraProperty.id}
              id={`${id}-${extraProperty.id}`}
              extraProperty={extraProperty}
              hint={hint}
              selected={selected}
              onSelect={onSelect}
              resetTextBox={resetTextBox}
              onContextMenu={onContextMenu}
              isEditingName={editingExtraPropertyId === extraProperty.id}
              onRenameExtraProperty={onRenameExtraProperty}
              onFinishRenameExtraProperty={onFinishRenameExtraProperty}
            />
          );
        })}
        {groupOnly ? (
          <CreateGroupOption
            inputText={inputText}
            hasMatches={matches.length > 0}
            resetTextBox={resetTextBox}
            onSelect={onSelect}
          />
        ) : (
          <CreateOptions
            inputText={inputText}
            hasMatches={matches.length > 0}
            resetTextBox={resetTextBox}
          />
        )}
      </Grid>
    );
  }),
);

interface ExtraPropertyOptionProps {
  id?: string;
  extraProperty: ClientExtraProperty;
  hint?: string;
  selected?: boolean;
  onSelect: (extraProperty: ClientExtraProperty) => void;
  resetTextBox?: () => void;
  onContextMenu?: (e: React.MouseEvent<HTMLElement>, extraProperty: ClientExtraProperty) => void;
  isEditingName?: boolean;
  onRenameExtraProperty?: (extraProperty: ClientExtraProperty, name: string) => void;
  onFinishRenameExtraProperty?: () => void;
}

export const ExtraPropertyOption = observer(
  ({
    id,
    extraProperty,
    hint,
    selected,
    onSelect,
    resetTextBox,
    onContextMenu,
    isEditingName = false,
    onRenameExtraProperty,
    onFinishRenameExtraProperty,
  }: ExtraPropertyOptionProps) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const renameCommittedRef = useRef(false);
    useEffect(() => {
      if (isEditingName) {
        renameCommittedRef.current = false;
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    }, [isEditingName]);

    const commitRename = useCallback(() => {
      if (renameCommittedRef.current) {
        return;
      }
      renameCommittedRef.current = true;
      const input = inputRef.current;
      if (input === null) {
        onFinishRenameExtraProperty?.();
        return;
      }
      const name = input.value.trim();
      if (name.length > 0) {
        onRenameExtraProperty?.(extraProperty, name);
      }
      onFinishRenameExtraProperty?.();
    }, [extraProperty, onFinishRenameExtraProperty, onRenameExtraProperty]);

    const onclick = useCallback(() => {
      if (isEditingName) {
        return;
      }
      onSelect(extraProperty);
      resetTextBox?.();
    }, [isEditingName, onSelect, resetTextBox, extraProperty]);

    const value = isEditingName ? (
      <input
        ref={inputRef}
        className="input"
        type="text"
        defaultValue={extraProperty.name}
        onClick={(event) => event.stopPropagation()}
        onBlur={commitRename}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') {
            event.preventDefault();
            commitRename();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            renameCommittedRef.current = true;
            onFinishRenameExtraProperty?.();
          }
        }}
      />
    ) : (
      extraProperty.name
    );
    return (
      <Row
        id={id}
        value={value}
        selected={selected}
        icon={<span>{IconSet.SMALL_ARROW_RIGHT}</span>}
        onClick={onclick}
        tooltip={extraProperty.name}
        onContextMenu={
          onContextMenu !== undefined ? (e) => onContextMenu(e, extraProperty) : undefined
        }
      >
        {hint !== undefined && hint.length > 0 ? (
          <GridCell
            className="tag-option-hint"
            __html={`${extraProperty.type} (${hint})`}
          ></GridCell>
        ) : (
          <GridCell className="tag-option-hint" __html={`${extraProperty.type}`} />
        )}
      </Row>
    );
  },
);

interface CreateGroupOptionProps {
  inputText: string;
  hasMatches: boolean;
  resetTextBox: () => void;
  onSelect: (extraProperty: ClientExtraProperty) => void;
}

const CreateGroupOption = ({
  inputText,
  hasMatches,
  resetTextBox,
  onSelect,
}: CreateGroupOptionProps) => {
  const { extraPropertyStore } = useStore();

  const createGroup = useCallback(async () => {
    if (inputText.length === 0 || extraPropertyStore.exists(inputText)) {
      return;
    }
    const newGroup = await extraPropertyStore.createExtraProperty(
      inputText,
      ExtraPropertyType.number,
      true,
    );
    onSelect(newGroup);
    resetTextBox();
  }, [extraPropertyStore, inputText, onSelect, resetTextBox]);

  if (inputText.length === 0 || extraPropertyStore.exists(inputText)) {
    return null;
  }

  return (
    <>
      {hasMatches && <RowSeparator />}
      <Row
        id="extra-property-create-group-option"
        selected={false}
        value={`Create Group "${inputText}"`}
        onClick={createGroup}
        icon={IconSet.PLUS}
      >
        <GridCell className="tag-option-hint" __html="numeric group" />
      </Row>
    </>
  );
};

interface CreateOptionProps {
  inputText: string;
  hasMatches: boolean;
  resetTextBox: () => void;
}

const CreateOptions = ({ inputText, hasMatches, resetTextBox }: CreateOptionProps) => {
  const { extraPropertyStore, uiStore } = useStore();

  const createExtraProperty = useCallback(
    async (type: ExtraPropertyType) => {
      const newExtraProperty = await extraPropertyStore.createExtraProperty(inputText, type);
      uiStore.dispatchToFileSelection(async (files) =>
        files.forEach((f) => f.setExtraProperty(newExtraProperty)),
      );
      resetTextBox();
    },
    [extraPropertyStore, inputText, resetTextBox, uiStore],
  );

  //Dont render if inputext is empty or already exists an extra property with the same name
  if (inputText.length === 0 || extraPropertyStore.exists(inputText)) {
    return null;
  }

  return (
    <>
      {hasMatches && <RowSeparator />}
      {Object.values(ExtraPropertyType).map((type) => (
        <Row
          key={type}
          id={`extra-property-create-option-${type}`}
          selected={false}
          value={`Create Property "${inputText}"`}
          onClick={() => createExtraProperty(type)}
          icon={IconSet.PLUS}
        >
          <GridCell className="tag-option-hint" __html={type} />
        </Row>
      ))}
    </>
  );
};
