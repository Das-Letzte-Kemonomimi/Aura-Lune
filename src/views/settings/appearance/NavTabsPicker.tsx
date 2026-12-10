import React, { useCallback, useState } from 'react';
import { ChevronDown } from '../../../components/ui/icons';
import { Button, Checkbox, Popover, SettingRow } from '../../../components/ui';
import { navTabs } from '../../../components/layout/navTabs';
import { PINNED_NAV_TAB, useNavTabs } from '../../../hooks/useNavTabs';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';

export interface NavTabsPickerProps {
  loc: Translations;
}

/** Navigation bar row: a dropdown that switches each view's entry on or off. */
export const NavTabsPicker: React.FC<NavTabsPickerProps> = ({ loc }) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { hiddenTabs, setTabVisible } = useNavTabs();
  // The player is always in the bar, so it is not a choice.
  const tabs = navTabs(loc).filter((tab) => tab.id !== PINNED_NAV_TAB);
  const shownCount = tabs.filter((tab) => !hiddenTabs.has(tab.id)).length;

  return (
    <SettingRow
      compact
      title={loc.settings.navTabsTitle}
      description={loc.settings.navTabsDesc}
      control={
        <Popover
          open={open}
          onClose={close}
          role="dialog"
          label={loc.settings.navTabsTitle}
          fixed
          align="end"
          className="w-64 gap-1 p-2"
          trigger={
            <Button
              size="sm"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => setOpen((prev) => !prev)}
            >
              {fmt(loc.settings.navTabsSummary, shownCount, tabs.length)}
              <ChevronDown className={cn('motion-safe:transition-transform', open && 'rotate-180')} />
            </Button>
          }
        >
          {tabs.map((tab) => (
            <Checkbox
              key={tab.id}
              label={
                <span className="flex items-center gap-2 [&>svg]:shrink-0">
                  {tab.icon}
                  {tab.label}
                </span>
              }
              checked={!hiddenTabs.has(tab.id)}
              onChange={(e) => setTabVisible(tab.id, e.target.checked)}
            />
          ))}
        </Popover>
      }
    />
  );
};
