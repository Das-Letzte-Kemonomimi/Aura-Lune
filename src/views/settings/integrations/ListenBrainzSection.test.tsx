import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import { fmt } from '../../../utils/fmt';
import { ListenBrainzSection } from './ListenBrainzSection';

const loc = getTranslations('en');

function clickTokenLink() {
  render(
    <ListenBrainzSection
      loc={loc}
      listenbrainzEnabled
      listenbrainzToken=""
      listenbrainzUser={null}
      listenbrainzStatusMsg={null}
      listenbrainzTesting={false}
      onToggleListenbrainz={vi.fn()}
      onListenbrainzTokenChange={vi.fn()}
      onTestListenbrainz={vi.fn()}
    />,
  );
  // `false` means the click was handled and the app's own window does not follow the link.
  return fireEvent.click(screen.getByRole('link', { name: loc.settings.listenbrainzGetToken }));
}

describe('ListenBrainzSection', () => {
  afterEach(cleanup);

  it('opens the token page in the system browser', () => {
    expect(clickTokenLink()).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('open_external_url', { url: 'https://listenbrainz.org/profile' });
  });

  it('says so when the browser does not open', async () => {
    invokeMock.mockRejectedValueOnce(new Error('no browser'));
    clickTokenLink();
    expect(await screen.findByText(fmt(loc.notifications.openLinkError, 'no browser'))).toBeTruthy();
  });
});
