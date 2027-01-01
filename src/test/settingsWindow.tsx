import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import { getTranslations } from '../i18n';
import type { SettingsTab } from '../types/navigation';
import { SettingsModal } from '../views/settings/SettingsModal';

/** Renders a settings page inside the settings window, which also shows the steps the page opens. */
export function renderInSettings(page: ReactNode, activeTab: SettingsTab = 'data') {
  const onClose = vi.fn();
  const onSelectTab = vi.fn();
  const view = render(
    <SettingsModal
      onClose={onClose}
      activeTab={activeTab}
      onSelectTab={onSelectTab}
      loc={getTranslations('en')}
      updateAvailable={false}
      appVersion="1.2.3"
    >
      {page}
    </SettingsModal>,
  );
  return { ...view, onClose, onSelectTab };
}
