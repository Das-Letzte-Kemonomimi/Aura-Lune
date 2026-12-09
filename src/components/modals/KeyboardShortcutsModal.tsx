import React, { useId } from 'react';
import { Keyboard } from '../ui/icons';
import { type Translations } from '../../i18n';
import { Button, Card, Kbd, ModalBody, ModalHeader, ModalShell } from '../ui';
import { useShortcutKeyLabels } from '../../hooks/useShortcutBindings';
import { requestOpenSettings } from '../../state/settingsNavigation';
import { SHORTCUT_ACTIONS, SHORTCUT_CATEGORIES, shortcutCategoryLabel } from '../../utils/shortcutBindings';

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
  loc: Translations;
}

/** Read-only cheat sheet of every shortcut, with the user's current keys. */
export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({ isOpen, onClose, loc }) => {
  const titleId = useId();
  const keysOf = useShortcutKeyLabels(loc);
  if (!isOpen) return null;

  return (
    <ModalShell onClose={onClose} size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.shortcuts.title}
        subtitle={loc.shortcuts.subtitle}
        icon={<Keyboard size={20} />}
        tone="cyan"
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-4">
          {SHORTCUT_CATEGORIES.map((category) => (
            <Card key={category} variant="inset" padding="sm" className="flex flex-col gap-2.5">
              <h4 className="label-caps text-accent-cyan">{shortcutCategoryLabel(category, loc)}</h4>
              <div className="flex flex-col gap-2">
                {SHORTCUT_ACTIONS.filter((a) => a.category === category).map((action) => (
                  <div key={action.id} className="flex items-center justify-between gap-2 text-ui">
                    <span className="text-fg-secondary">{action.label(loc)}</span>
                    <Kbd>{keysOf(action.id)}</Kbd>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
        <Button variant="tinted" tone="cyan" onClick={() => {
            onClose();
            requestOpenSettings('shortcuts');
          }} className="self-end">
          <Keyboard />
          {loc.shortcuts.customize}
        </Button>
      </ModalBody>
    </ModalShell>
  );
};
