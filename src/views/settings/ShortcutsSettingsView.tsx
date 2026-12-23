import React, { useEffect, useMemo, useState } from 'react';
import { Keyboard, RotateCcw } from '../../components/ui/icons';
import { Badge, Button, Callout, IconButton, Kbd, SettingRow, SettingsGroup } from '../../components/ui';
import { useKeyboardLayout, useShortcutBindings } from '../../hooks/useShortcutBindings';
import { type Translations } from '../../i18n';
import { fmt } from '../../utils/fmt';
import {
  SHORTCUT_ACTIONS,
  SHORTCUT_CATEGORIES,
  bindingFromEvent,
  findConflictDetail,
  getShortcutAction,
  isBrowserReserved,
  shortcutCategoryLabel,
  type Binding,
  type DefaultBinding,
  type ShortcutActionId,
} from '../../utils/shortcutBindings';
import { formatActionKeys, formatBinding, keyNamesFor } from '../../utils/shortcutLabels';
import { SettingsPage } from './SettingsPage';

export interface ShortcutsSettingsViewProps {
  loc: Translations;
}

/** What the last key press in capture mode ran into. */
type Notice =
  | { kind: 'reserved'; id: ShortcutActionId; text: string }
  | { kind: 'conflict'; id: ShortcutActionId; binding: Binding; other: ShortcutActionId; collided: DefaultBinding };

/** Settings → Shortcuts: every shortcut with its keys, and a way to change or reset each one. */
export const ShortcutsSettingsView: React.FC<ShortcutsSettingsViewProps> = ({ loc }) => {
  const { bindings, setBinding, swapBindings, resetBinding, resetAll, isCustomized } = useShortcutBindings();
  const layout = useKeyboardLayout();
  const keyNames = useMemo(() => keyNamesFor(loc), [loc]);
  const [capturing, setCapturing] = useState<ShortcutActionId | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmingResetAll, setConfirmingResetAll] = useState(false);

  // While a row waits for a key, every key press is taken here, before the app's own shortcuts and
  // before a dialog's Esc handler see it (the listener sits first in the capture phase).
  useEffect(() => {
    if (!capturing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // Tab keeps moving focus (which ends the capture), so a keyboard user is never trapped.
      if (e.key === 'Tab') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        setCapturing(null);
        setNotice(null);
        return;
      }
      const binding = bindingFromEvent(e);
      if (!binding) return;

      // Copy, paste, reload and DevTools belong to the WebView: refuse them like a fixed key.
      if (isBrowserReserved(binding)) {
        setNotice({ kind: 'reserved', id: capturing, text: fmt(loc.shortcuts.reservedMsg, formatBinding(binding, layout, keyNames)) });
        return;
      }
      const conflict = findConflictDetail(bindings, capturing, binding, e.key);
      if (conflict === null) {
        setBinding(capturing, binding);
        setCapturing(null);
        setNotice(null);
        return;
      }
      if (getShortcutAction(conflict.id).fixed) {
        setNotice({ kind: 'reserved', id: capturing, text: fmt(loc.shortcuts.reservedMsg, formatBinding(binding, layout, keyNames)) });
        return;
      }
      setNotice({ kind: 'conflict', id: capturing, binding, other: conflict.id, collided: conflict.binding });
      setCapturing(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [bindings, capturing, keyNames, layout, loc.shortcuts.reservedMsg, setBinding]);

  const startCapture = (id: ShortcutActionId) => {
    setNotice(null);
    setCapturing(id);
  };

  const hasCustomKeys = SHORTCUT_ACTIONS.some((a) => !a.fixed && isCustomized(a.id));

  const renderNotice = (id: ShortcutActionId) => {
    if (notice?.id !== id) return null;
    if (notice.kind === 'reserved') {
      return (
        <Callout tone="danger" className="py-2 text-xs">
          {notice.text}
        </Callout>
      );
    }
    const otherLabel = getShortcutAction(notice.other).label(loc);
    return (
      <Callout tone="amber" className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
        <span>{fmt(loc.shortcuts.conflictMsg, formatBinding(notice.binding, layout, keyNames), otherLabel)}</span>
        <span className="flex items-center gap-2">
          <Button
            size="sm"
            variant="tinted"
            tone="amber"
            onClick={() => {
              swapBindings(notice.id, notice.binding, notice.other, notice.collided);
              setNotice(null);
            }}
          >
            {loc.shortcuts.swap}
          </Button>
          <Button size="sm" onClick={() => setNotice(null)}>
            {loc.common.cancel}
          </Button>
        </span>
      </Callout>
    );
  };

  const resetAllControl = confirmingResetAll ? (
    <>
      <span className="text-xs text-fg-muted">{loc.shortcuts.resetAllConfirm}</span>
      <Button
        size="sm"
        variant="danger"
        onClick={() => {
          resetAll();
          setCapturing(null);
          setNotice(null);
          setConfirmingResetAll(false);
        }}
      >
        {loc.common.confirm}
      </Button>
      <Button size="sm" onClick={() => setConfirmingResetAll(false)}>
        {loc.common.cancel}
      </Button>
    </>
  ) : (
    <Button size="sm" disabled={!hasCustomKeys} onClick={() => setConfirmingResetAll(true)}>
      <RotateCcw />
      {loc.shortcuts.resetAll}
    </Button>
  );

  return (
    <SettingsPage
      title={loc.shortcuts.title}
      description={loc.shortcuts.editorHint}
      icon={<Keyboard />}
      actions={resetAllControl}
    >
      {SHORTCUT_CATEGORIES.map((category) => (
        <SettingsGroup key={category} label={shortcutCategoryLabel(category, loc)}>
          {SHORTCUT_ACTIONS.filter((a) => a.category === category).map((action) => {
            const label = action.label(loc);
            const isCapturing = capturing === action.id;
            const keys = formatActionKeys(bindings[action.id], layout, keyNames);
            return (
              <SettingRow
                key={action.id}
                compact
                title={label}
                control={
                  action.fixed ? (
                    <span className="flex items-center gap-2">
                      <Badge>{loc.shortcuts.fixedLabel}</Badge>
                      <Kbd>{keys}</Kbd>
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      {isCustomized(action.id) && <Badge tone="cyan">{loc.shortcuts.customBadge}</Badge>}
                      <Button
                        size="sm"
                        variant={isCapturing ? 'tinted' : 'secondary'}
                        tone="purple"
                        aria-label={fmt(loc.shortcuts.changeLabel, label)}
                        aria-pressed={isCapturing}
                        onClick={() => (isCapturing ? setCapturing(null) : startCapture(action.id))}
                        onBlur={() => isCapturing && setCapturing(null)}
                      >
                        {isCapturing ? loc.shortcuts.pressKeys : <Kbd>{keys}</Kbd>}
                      </Button>
                      {isCustomized(action.id) && (
                        <IconButton
                          size="sm"
                          label={`${loc.shortcuts.resetOne}: ${label}`}
                          onClick={() => {
                            resetBinding(action.id);
                            setNotice((n) => (n?.id === action.id ? null : n));
                          }}
                        >
                          <RotateCcw />
                        </IconButton>
                      )}
                    </span>
                  )
                }
              >
                {renderNotice(action.id)}
              </SettingRow>
            );
          })}
        </SettingsGroup>
      ))}
    </SettingsPage>
  );
};
