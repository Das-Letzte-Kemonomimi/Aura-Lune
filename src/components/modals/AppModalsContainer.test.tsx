import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, it, vi } from 'vitest';
import { TestAppContexts } from '../../test/appContexts';
import { AppModalsContainer } from './AppModalsContainer';

vi.mock('./SleepTimerModal', () => ({ SleepTimerModal: () => <div role="dialog" aria-label="Sleep timer" /> }));
// A dialog whose code never finishes loading.
vi.mock('./KeyboardShortcutsModal', () => new Promise(() => {}));
vi.mock('./hosts/appModalHosts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./hosts/appModalHosts')>()),
  MenuActionHosts: () => null,
}));

afterEach(cleanup);

it('keeps an open dialog on screen while the code of another one loads', async () => {
  const view = (isShortcutsModalOpen: boolean) => (
    <TestAppContexts modals={{ isSleepTimerOpen: true, isShortcutsModalOpen }}>
      <AppModalsContainer />
    </TestAppContexts>
  );
  const { rerender } = render(view(false));
  await screen.findByRole('dialog', { name: 'Sleep timer' });

  await act(async () => rerender(view(true)));

  // React hides what a suspended boundary holds, which takes it out of the accessibility tree.
  screen.getByRole('dialog', { name: 'Sleep timer' });
});
