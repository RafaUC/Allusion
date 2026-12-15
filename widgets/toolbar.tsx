import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconSet } from 'widgets/icons';

type ToolbarAlignment = 'start' | 'end';

interface ToolbarProps {
  children?: React.ReactNode;
  controls?: string;
  id?: string;
  label?: string;
  labelledby?: string;
  isCompact?: boolean;
  className?: string;
  /** Show the control that flips the toolbar between start/end alignment. */
  showAlignToggle?: boolean;
}

const Toolbar: React.FC<ToolbarProps> = (props: ToolbarProps) => {
  const {
    children,
    id,
    label,
    labelledby,
    isCompact = false,
    controls,
    className,
    showAlignToggle = true,
  } = props;
  const toolbar = useRef<HTMLDivElement>(null);
  // The value is local to this toolbar instance on purpose. `null` means the
  // CSS alignment was neither start nor end (e.g. centered).
  const [alignment, setAlignment] = useState<ToolbarAlignment | null>(null);

  // Either the first item or last focused toolbar item needs to be part of the
  // tab order.
  // A data attribute is used to find items. A role would mess up other kinds
  // of toolbar items like (radio) buttons and a class seems to always create
  // more of a mess for JS and CSS.
  useEffect(() => {
    if (toolbar.current === null) {
      return;
    }

    const lastFocusedItem = toolbar.current.querySelector('[tabindex="0"]');
    if (lastFocusedItem === null) {
      const firstToolbarItem: HTMLElement | null = toolbar.current.querySelector('[tabindex="-1"]');
      if (firstToolbarItem !== null) {
        firstToolbarItem.tabIndex = 0;
      }
    }
  }, [children]);

  // Adopt a start/end CSS alignment as the initial state so the toggle icon
  // and its placement reflect the real alignment on mount. Other values
  // (center, space-between...) are left untouched until the user clicks.
  useLayoutEffect(() => {
    if (alignment !== null || !showAlignToggle || toolbar.current === null) {
      return;
    }
    const justify = getComputedStyle(toolbar.current).justifyContent;
    if (
      justify === 'flex-start' ||
      justify === 'start' ||
      justify === 'left' ||
      justify === 'normal'
    ) {
      setAlignment('start');
    } else if (justify === 'flex-end' || justify === 'end' || justify === 'right') {
      setAlignment('end');
    }
  }, [alignment, showAlignToggle]);

  const toggleAlignment = useCallback(() => {
    setAlignment((current) => {
      if (current !== null) {
        return current === 'start' ? 'end' : 'start';
      }
      // First click flips whatever the current CSS alignment is.
      const justify = toolbar.current ? getComputedStyle(toolbar.current).justifyContent : '';
      const isStart =
        justify === 'flex-start' ||
        justify === 'start' ||
        justify === 'left' ||
        justify === 'normal';
      return isStart ? 'end' : 'start';
    });
  }, []);

  let alignLabel = 'Toggle toolbar alignment';
  if (alignment === 'start') {
    alignLabel = 'Align toolbar items to the right';
  } else if (alignment === 'end') {
    alignLabel = 'Align toolbar items to the left';
  }

  return (
    <div
      ref={toolbar}
      role="toolbar"
      id={id}
      className={className}
      data-compact={isCompact}
      data-align={alignment ?? undefined}
      style={
        alignment !== null
          ? { justifyContent: alignment === 'start' ? 'flex-start' : 'flex-end' }
          : undefined
      }
      aria-label={label}
      aria-labelledby={labelledby}
      aria-controls={controls}
    >
      {children}
      {showAlignToggle && (
        <button
          type="button"
          className="toolbar-align-toggle"
          aria-label={alignLabel}
          data-tooltip={alignLabel}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            toggleAlignment();
          }}
        >
          {alignment === 'end' ? IconSet.ALIGN_LEFT : IconSet.ALIGN_RIGHT}
        </button>
      )}
    </div>
  );
};

Toolbar.displayName = 'Toolbar';

interface ToolbarButtonProps {
  id?: string;
  text: React.ReactText;
  icon: JSX.Element;
  onClick?: (event: React.MouseEvent) => void;
  isCollapsible?: boolean;
  tooltip?: string;
  disabled?: boolean;
  tabIndex?: 0 | -1;
  pressed?: boolean;
  checked?: boolean;
  controls?: string;
  type?: 'button' | 'submit' | 'reset';
  title?: string;
  className?: string;
}

const ToolbarButton = (props: ToolbarButtonProps) => {
  const {
    id,
    onClick,
    icon,
    text,
    pressed,
    checked,
    disabled,
    tooltip,
    isCollapsible = true,
    controls,
    tabIndex,
    type,
    title,
    className,
  } = props;
  return (
    <button
      data-collapsible={isCollapsible}
      id={id}
      className={className ? `toolbar-button ${className}` : 'toolbar-button'}
      onClick={disabled ? undefined : onClick}
      aria-pressed={pressed}
      aria-checked={checked}
      aria-disabled={disabled}
      aria-controls={controls}
      tabIndex={tabIndex} // FIXME: Implement toolbar keyboard navigation.
      data-tooltip={tooltip ?? text}
      title={title}
      type={type}
    >
      {icon}
      <span className="btn-content-text">{text}</span>
    </button>
  );
};

export { Toolbar, ToolbarButton };
