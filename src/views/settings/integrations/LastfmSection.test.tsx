import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LastfmStatus } from '../../../hooks/useScrobblerManager';
import { getTranslations } from '../../../i18n';
import { LastfmSection } from './LastfmSection';

function renderWith(lastfmStatus: LastfmStatus) {
  render(
    <LastfmSection
      loc={getTranslations('en')}
      lastfmEnabled
      lastfmUsername="ana"
      lastfmSessionKey="key"
      lastfmPendingToken={null}
      lastfmTesting={false}
      lastfmStatus={lastfmStatus}
      lastfmCustomKey=""
      lastfmCustomSecret=""
      onToggleLastfm={vi.fn()}
      onConnectLastfm={vi.fn()}
      onConfirmLastfmAuth={vi.fn()}
      onDisconnectLastfm={vi.fn()}
      onManualLastfmSessionKeyChange={vi.fn()}
      onValidateLastfmSession={vi.fn()}
      onSaveLastfmCustomKeys={vi.fn()}
    />,
  );
}

describe('the status of the Last.fm sign-in', () => {
  afterEach(cleanup);

  // The texts are from another language: they stay as they were when the language changes.
  it.each([
    ['ok', 'Połączono jako: @ana', 'status'],
    ['waiting', 'Zatwierdź dostęp w przeglądarce.', 'status'],
    ['error', 'Nieprawidłowa sesja', 'alert'],
  ] as const)('shows %s by its kind, whatever the language of the text', (kind, text, role) => {
    renderWith({ kind, text });
    expect(screen.getByRole(role).textContent).toBe(text);
    expect(screen.queryByRole(role === 'alert' ? 'status' : 'alert')).toBeNull();
  });
});
