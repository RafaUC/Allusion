import { action, IComputedValue } from 'mobx';
import React, {
  ForwardedRef,
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { camelCaseToSpaced } from 'common/fmt';
import {
  ExtraPropertyOperators,
  isExtraPropertyOperatorType,
  NumberOperators,
  SearchConjunction,
  SearchConjunctions,
  StringOperators,
} from '../../../api/data-storage-search';
import { IMG_EXTENSIONS } from '../../../api/file';
import { BinaryOperators, OperatorType, TagOperators } from '../../../api/search-criteria';
import { TagSelector } from '../../components/TagSelector';
import { useStore } from '../../contexts/StoreContext';
import {
  ExtraPropertyOperatorLabels,
  NumberOperatorSymbols,
  SearchConjuctionSymbols,
  StringOperatorLabels,
  TagOperatorLabels,
} from '../../entities/SearchCriteria';
import { ClientTag } from '../../entities/Tag';
import {
  CritIndexPath,
  Criteria,
  FileKeyOptions,
  Key,
  Operator,
  TagValue,
  Value,
  defaultQuery,
  parseIndexPath,
} from './data';
import { ExtraPropertySelector } from 'src/frontend/components/ExtraPropertySelector';
import { ClientExtraProperty } from 'src/frontend/entities/ExtraProperty';
import { usePopover } from 'widgets/popovers/usePopover';
import { ExtraPropertyType } from 'src/api/extraProperty';
import { Observer } from 'mobx-react-lite';
import { debounce } from 'common/timeout';

function formatPath(path: string): string {
  return parseIndexPath(path)
    .map((v) => v + 1)
    .join('.');
}

interface IndexInputProps {
  path: string;
  setValue: (toIndexPat: CritIndexPath) => void;
  labelledby?: string;
}

export const IndexInput = ({ path, setValue, labelledby }: IndexInputProps) => {
  const [text, setText] = useState(formatPath(path));

  useEffect(() => {
    setText(formatPath(path));
  }, [path]);

  const debounceSetValue = useMemo(() => debounce(setValue, 0), [setValue]);
  const commit = useCallback(
    (raw: string) => {
      // allow to set incomplete paths while typing but not commit them
      if (raw.endsWith('.')) {
        return;
      }
      const parts = raw ? raw.split('.') : [];
      const path: number[] = [];
      for (const part of parts) {
        if (part === '') {
          return;
        }
        let index = parseInt(part, 10);
        if (isNaN(index)) {
          return;
        }
        // UI is 1-based
        index = Math.max(index, 1);
        path.push(index - 1);
      }

      const normalizedText = path.map((v) => v + 1).join('.');
      setText(normalizedText);
      debounceSetValue(path);
    },
    [debounceSetValue],
  );

  const handleInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (!/^\d*(\.\d*)*$/.test(raw)) {
      return;
    }
    setText(raw);
    //commit(raw);
  }, []);

  const handleKeydown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        commit(text);
      }
    },
    [commit, text],
  );

  const handleBlur = () => {
    commit(text);
  };

  return (
    <input
      aria-labelledby={labelledby}
      className="input criteria-input"
      type="text"
      placeholder="e.g. 1.2.3"
      value={text}
      inputMode="numeric"
      onInput={handleInput}
      onBlur={handleBlur}
      onKeyDown={handleKeydown}
    />
  );
};

export interface ConjuctionSelectorProps {
  labelledby: string;
  value: SearchConjunction;
  setConjunction: (conjunction: SearchConjunction) => void;
}

export const ConjuctionSelector = ({
  labelledby,
  value,
  setConjunction,
}: ConjuctionSelectorProps) => {
  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const conjunction = e.target.value as SearchConjunction;
    setConjunction(conjunction);
  };

  return (
    <select
      className="conjunction-input"
      aria-labelledby={labelledby}
      onChange={handleChange}
      value={value}
    >
      {SearchConjunctions.map((sc) => toOperatorOption(sc, SearchConjuctionSymbols))}
    </select>
  );
};

type SetCriteria = (fn: (criteria: Criteria) => Criteria) => void;

interface IKeySelector {
  labelledby: string;
  dispatch: SetCriteria;
  keyValue: Key;
  extraProperty?: ClientExtraProperty;
  operator?: OperatorType;
}

export const KeySelector = forwardRef(function KeySelector(
  { labelledby, keyValue, dispatch, extraProperty }: IKeySelector,
  ref: ForwardedRef<HTMLSelectElement>,
) {
  const [showExtraSelector, setShowExtraSelector] = useState(false);
  const { style, reference, floating, update } = usePopover('bottom-start', [
    'right',
    'left',
    'bottom',
    'top',
  ]);

  useLayoutEffect(() => {
    if (showExtraSelector) {
      update();
    }
  }, [showExtraSelector, update]);

  const handleBlur = useRef((e: React.FocusEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setShowExtraSelector(false);
    }
  }).current;

  const handleCloseExtraSelector = () => setShowExtraSelector(false);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const key = e.target.value as Key;
      if (key === 'extraProperties' || key === 'groups') {
        setShowExtraSelector(true);
      } else {
        dispatch((criteria) => {
          // Keep the text value and operator when switching between text keys
          if ([criteria.key, key].every((k) => ['name', 'absolutePath'].includes(k))) {
            criteria.key = key; // Type Key and assigned Criteria K must overlap completely if not this will show error.
            return { ...criteria };
          } else {
            return defaultQuery(key);
          }
        });
      }
    },
    [dispatch],
  );

  const handleExtraPropertySelect = useCallback(
    (eventExtraProperty: ClientExtraProperty) => {
      setShowExtraSelector(false);
      dispatch((criteria) => {
        if (criteria.key === 'groups') {
          return {
            ...criteria,
            extraProperty: eventExtraProperty.id,
            value: 0,
            operator: 'existsInFile',
          } as Criteria;
        }
        if (
          criteria.key === 'extraProperties' &&
          'extraProperty' in criteria &&
          extraProperty !== undefined &&
          extraProperty.type === eventExtraProperty.type
        ) {
          criteria.extraProperty = eventExtraProperty.id;
          return { ...criteria };
        } else {
          const newCriteria: Criteria = defaultQuery('extraProperties', eventExtraProperty.type);
          if ('extraProperty' in newCriteria) {
            newCriteria.extraProperty = eventExtraProperty.id;
          }
          return newCriteria;
        }
      });
    },
    [dispatch, extraProperty],
  );

  const actualValue = keyValue === 'extraProperties' && extraProperty !== undefined ? '' : keyValue;
  const counter =
    extraProperty !== undefined
      ? ({
          get: () =>
            new Map<ClientExtraProperty, [number, number | undefined]>([
              [extraProperty, [1, undefined]],
            ]),
        } as IComputedValue<Map<ClientExtraProperty, [number, number | undefined]>>)
      : undefined;

  return (
    <div ref={reference} tabIndex={-1} onBlur={handleBlur}>
      <select
        className="criteria-input"
        ref={ref}
        aria-labelledby={labelledby}
        onChange={handleChange}
        onMouseDown={handleCloseExtraSelector} // used instead of onclick because this nneds to be executed before calling onChange
        value={actualValue}
      >
        {keyValue === 'extraProperties' && extraProperty && (
          <option value="" hidden>
            <Observer>{() => <>EP: {extraProperty.name}</>}</Observer>
          </option>
        )}
        {Object.entries(FileKeyOptions).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>

      {showExtraSelector && (
        <div ref={floating} data-popover data-open={showExtraSelector} style={style}>
          <ExtraPropertySelector
            counter={counter}
            onSelect={handleExtraPropertySelect}
            groupOnly={keyValue === 'groups'}
          />
        </div>
      )}
    </div>
  );
});

type FieldInput<V> = IKeySelector & { value: V };

export const OperatorSelector = ({
  labelledby,
  keyValue,
  value,
  dispatch,
  extraProperty,
}: FieldInput<Operator>) => {
  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const operator = e.target.value as Operator;
    dispatch((criteria) => {
      criteria.operator = operator;
      return { ...criteria };
    });
  };

  return (
    <select
      className="criteria-input"
      aria-labelledby={labelledby}
      onChange={handleChange}
      value={value}
    >
      {getOperatorOptions(keyValue, extraProperty?.type)}
    </select>
  );
};

export const ValueInput = ({
  labelledby,
  keyValue,
  value,
  dispatch,
  extraProperty,
  operator,
}: FieldInput<Value>) => {
  switch (keyValue) {
    case 'name':
    case 'absolutePath':
      return <PathInput labelledby={labelledby} value={value as string} dispatch={dispatch} />;
    case 'tags':
      return <TagInput labelledby={labelledby} value={value as TagValue} dispatch={dispatch} />;
    case 'extension':
      return <ExtensionInput labelledby={labelledby} value={value as string} dispatch={dispatch} />;
    case 'size':
    case 'width':
    case 'height':
      return <NumberInput labelledby={labelledby} value={value as number} dispatch={dispatch} />;
    case 'dateAdded':
    case 'dateCreated':
    case 'dateModified':
    case 'dateModifiedOS':
      return <DateAddedInput labelledby={labelledby} value={value as Date} dispatch={dispatch} />;
    case 'groups':
      return <input disabled className="input criteria-input" type="text" />;
    case 'extraProperties': {
      if (extraProperty !== undefined && operator !== undefined) {
        if (isExtraPropertyOperatorType(operator)) {
          return <input disabled className="input criteria-input" type="text" />;
        } else if (extraProperty.type === ExtraPropertyType.number) {
          return (
            <NumberInput labelledby={labelledby} value={value as number} dispatch={dispatch} />
          );
        } else if (extraProperty.type === ExtraPropertyType.text) {
          return <PathInput labelledby={labelledby} value={value as string} dispatch={dispatch} />;
        }
      }
      return <p>This should never happen.</p>;
    }
    default: {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const _exhaustiveCheck: never = keyValue;
      return <p>This should never happen.</p>;
    }
  }
};

type ValueInput<V> = Omit<FieldInput<V>, 'keyValue'>;

const PathInput = ({ labelledby, value, dispatch }: ValueInput<string>) => {
  return (
    <input
      aria-labelledby={labelledby}
      className="input criteria-input"
      type="text"
      defaultValue={value}
      onBlur={(e) => dispatch(setValue(e.target.value))}
    />
  );
};

const TagInput = ({ value, dispatch }: ValueInput<TagValue>) => {
  const { tagStore } = useStore();
  const [selection, setSelection] = useState(value !== undefined ? tagStore.get(value) : undefined);

  const handleSelect = action((t: ClientTag) => {
    dispatch(setValue(t.id));
    setSelection(t);
  });

  const handleDeselect = () => {
    dispatch(setValue(undefined));
    setSelection(undefined);
  };

  // TODO: tooltips don't work; they're behind the dialog, arghghgh
  return (
    <TagSelector
      selection={selection ? [selection] : []}
      onSelect={handleSelect}
      onDeselect={handleDeselect}
      onClear={handleDeselect}
    />
  );
};

// TODO: needs some more work:
//  - default value of Untagged is unintuitive (you need to manually clear the text field first in order to pick a tag)
//  - and doesn't support large nested tag names well (width of popout is too wide). Maybe already fixed this when reverting to old TagSelector?

// const TagInput = observer(({ labelledby, value, dispatch }: ValueInput<TagValue>) => {
//   const { tagStore } = useStore();
//   const data: TagOptions[] = [
//     { label: 'System Tags', options: [{ id: undefined, name: 'Untagged' }] },
//     { label: 'My Tags', options: tagStore.tagList },
//   ];

//   const handleChange = (v: TagOption) => {
//     const id = v.id;
//     dispatch((criteria) => {
//       criteria.value = id;
//       return { ...criteria };
//     });
//   };

//   return (
//     <GridCombobox
//       value={value}
//       isSelected={(option: TagOption, selection: TagValue) => option.id === selection}
//       onChange={handleChange}
//       data={data}
//       colcount={2}
//       labelFromOption={labelFromOption}
//       renderOption={renderOption}
//       textboxLabelledby={labelledby}
//     />
//   );
// });

// interface TagOptions {
//   label: string;
//   options: readonly TagOption[];
// }

// interface TagOption {
//   id: TagValue;
//   name: string;
// }

// const labelFromOption = action((t: ClientTag) => t.name);

// const renderOption = (tag: TagOption | ClientTag, index: number, selection: boolean) => {
//   if (tag instanceof ClientTag) {
//     return renderTagOption(tag, index, selection);
//   } else {
//     return renderSystemTag(tag, index, selection);
//   }
// };

// const renderSystemTag = (tag: TagOption, index: number, selection: boolean) => {
//   const id = tag.id ?? '';
//   return (
//     <GridOption key={id} rowIndex={index} selected={selection || undefined}>
//       <GridOptionCell id={id} colIndex={1} colspan={2}>
//         {tag.name}
//       </GridOptionCell>
//     </GridOption>
//   );
// };

// const renderTagOption = action((tag: ClientTag, index: number, selection: boolean) => {
//   const id = tag.id;
//   const path = tag.treePath.map((t: ClientTag) => t.name).join(' › ') ?? [];
//   const hint = path.slice(0, Math.max(0, path.length - tag.name.length - 3));

//   return (
//     <GridOption key={id} rowIndex={index} selected={selection || undefined} data-tooltip={path}>
//       <GridOptionCell id={id} colIndex={1}>
//         <span
//           className="combobox-popup-option-icon"
//           style={{ color: tag.viewColor }}
//           aria-hidden={true}
//         >
//           {IconSet.TAG}
//         </span>
//         {tag.name}
//       </GridOptionCell>
//       <GridOptionCell className="tag-option-hint" id={id + '-hint'} colIndex={2}>
//         {hint}
//       </GridOptionCell>
//     </GridOption>
//   );
// });

const ExtensionInput = ({ labelledby, value, dispatch }: ValueInput<string>) => (
  <select
    className="criteria-input"
    aria-labelledby={labelledby}
    onChange={(e) => dispatch(setValue(e.target.value))}
    value={value}
  >
    {IMG_EXTENSIONS.map((ext) => (
      <option key={ext} value={ext}>
        {ext.toUpperCase()}
      </option>
    ))}
  </select>
);

const NumberInput = ({ value, labelledby, dispatch }: ValueInput<number>) => {
  return (
    <input
      aria-labelledby={labelledby}
      className="input criteria-input"
      type="number"
      defaultValue={value}
      min={0}
      onChange={(e) => {
        const value = e.target.valueAsNumber;
        if (value) {
          dispatch(setValue(value));
        }
      }}
    />
  );
};

const DateAddedInput = ({ value, labelledby, dispatch }: ValueInput<Date>) => {
  return (
    <input
      aria-labelledby={labelledby}
      className="input criteria-input"
      type="date"
      max={new Date().toISOString().slice(0, 10)}
      defaultValue={value.toISOString().slice(0, 10)}
      onChange={(e) => {
        if (e.target.valueAsDate) {
          dispatch(setValue(e.target.valueAsDate));
        }
      }}
    />
  );
};

function getOperatorOptions(key: Key, extraPropertyType?: ExtraPropertyType) {
  switch (key) {
    case 'size':
    case 'width':
    case 'height':
    case 'dateAdded':
    case 'dateCreated':
    case 'dateModified':
    case 'dateModifiedOS':
      return NumberOperators.map((op) => toOperatorOption(op, NumberOperatorSymbols));
    case 'extension':
      return BinaryOperators.map((op) => toOperatorOption(op));
    case 'name':
    case 'absolutePath':
      return StringOperators.map((op) => toOperatorOption(op, StringOperatorLabels));
    case 'tags':
      return TagOperators.map((op) => toOperatorOption(op, TagOperatorLabels));
    case 'groups':
      return ExtraPropertyOperators.filter((operator) => operator === 'existsInFile').map((op) =>
        toOperatorOption(op, ExtraPropertyOperatorLabels),
      );
    case 'extraProperties': {
      if (extraPropertyType !== undefined) {
        const epOperators = ExtraPropertyOperators.map((op) =>
          toOperatorOption(op, ExtraPropertyOperatorLabels),
        );
        if (extraPropertyType === ExtraPropertyType.number) {
          return [
            ...NumberOperators.map((op) => toOperatorOption(op, NumberOperatorSymbols)),
            ...epOperators,
          ];
        } else if (extraPropertyType === ExtraPropertyType.text) {
          return [
            ...StringOperators.map((op) => toOperatorOption(op, StringOperatorLabels)),
            ...epOperators,
          ];
        }
      }
      break;
    }
    default: {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const _exhaustiveCheck: never = key;
      break;
    }
  }
  return [];
}

export const toOperatorOption = <T extends string>(o: T, labels?: Record<T, string>) => (
  <option key={o} value={o}>
    {labels && o in labels ? labels[o] : camelCaseToSpaced(o)}
  </option>
);

function setValue(value: Value): (criteria: Criteria) => Criteria {
  return (criteria: Criteria): Criteria => {
    criteria.value = value;
    return { ...criteria };
  };
}
