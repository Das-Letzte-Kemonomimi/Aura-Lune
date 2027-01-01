import type React from 'react';
import { useRef } from 'react';
import { useGlide } from '../../hooks/useGlide';
import { tabAfterKey } from './tabKeys';
import { ToolGroup } from './ToolGroup';

interface SettingsNavItem<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  /** Bubble pinned to the item's top-right corner (e.g. the "new" marker on Updates); it floats over the item, so it never changes the layout. */
  badge?: React.ReactNode;
}

export interface SettingsNavGroup<T extends string> {
  id: string;
  /** Eyebrow label shown above the items. */
  label: string;
  items: readonly SettingsNavItem<T>[];
}

interface SettingsNavProps<T extends string> {
  groups: readonly SettingsNavGroup<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Accessible name of the whole list. */
  label: string;
  /** Builds the `id` of each tab so a `tabpanel` can reference it with `aria-labelledby`. */
  tabId: (id: T) => string;
  /** The `id` of the panel each tab controls (`aria-controls`). */
  panelId: string;
}

/**
 * Navigation of the settings modal: a `tablist` of grouped tabs with a solid purple active item (as
 * in `AppNavbar`). It is a scrollable strip that becomes a side rail inside an `@container` ancestor
 * at `@3xl`, so it accepts all four arrow keys. Only the selected tab is in the Tab order; the
 * arrows, Home and End move the selection.
 */
export function SettingsNav<T extends string>({ groups, value, onChange, label, tabId, panelId }: SettingsNavProps<T>) {
  const tabRefs = useRef(new Map<T, HTMLButtonElement>());
  const marker = useGlide(value);
  const ids = groups.flatMap((group) => group.items.map((item) => item.id));

  const onKeyDown = (e: React.KeyboardEvent, id: T) => {
    const next = tabAfterKey(e.key, ids.indexOf(id), ids.length);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(ids[next]);
    tabRefs.current.get(ids[next])?.focus();
  };

  return (
    <ToolGroup
      role="tablist"
      label={label}
      className="relative scrollbar-none flex gap-1 overflow-x-auto @3xl:flex-col @3xl:gap-3 @3xl:overflow-visible"
    >
      {groups.map((group) => (
        <div key={group.id} className="flex shrink-0 gap-0.5 @3xl:shrink @3xl:flex-col">
          <div aria-hidden="true" className="label-caps hidden px-3 pt-1 pb-0.5 text-fg-muted @3xl:block">
            {group.label}
          </div>
          {group.items.map((item) => {
            const selected = item.id === value;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  if (el) tabRefs.current.set(item.id, el);
                  else tabRefs.current.delete(item.id);
                }}
                type="button"
                role="tab"
                id={tabId(item.id)}
                title={item.label}
                aria-selected={selected}
                aria-controls={selected ? panelId : undefined}
                tabIndex={selected ? 0 : -1}
                onClick={() => onChange(item.id)}
                onKeyDown={(e) => onKeyDown(e, item.id)}
                className="relative z-1 isolate flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-left text-ui font-semibold whitespace-nowrap text-fg-secondary hover:bg-tint hover:text-fg aria-selected:z-0 aria-selected:text-white @3xl:shrink"
              >
                {selected && <span ref={marker} aria-hidden="true" className="absolute inset-0 -z-1 rounded-[inherit] bg-place" />}
                {item.icon}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.badge && (
                  <span className="pointer-events-none absolute -top-1 -right-0.5 z-1 flex">{item.badge}</span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </ToolGroup>
  );
}
