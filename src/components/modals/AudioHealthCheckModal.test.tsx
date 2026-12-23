// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AudioHealthCheckModal } from './AudioHealthCheckModal';
import { HEALTHY, plugin } from './health-check/healthFixture';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';

const t = getTranslations('en').healthCheck;
const show = () => render(<AudioHealthCheckModal isOpen onClose={vi.fn()} currentLang="en" />);

describe('AudioHealthCheckModal', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('says that everything works', async () => {
    invokeMock.mockResolvedValue(HEALTHY);
    show();

    expect(await screen.findByText(t.verdictOk)).toBeTruthy();
    expect(screen.queryByRole('region', { name: t.needsAttention })).toBeNull();
  });

  it('shows a problem with its fix, and clears it when the next run passes', async () => {
    invokeMock.mockResolvedValueOnce({ ...HEALTHY, effects: [plugin('reverb', [], ['bad'])] });
    show();

    expect(await screen.findByText(fmt(t.verdictProblems, 1))).toBeTruthy();
    expect(screen.getByRole('region', { name: t.needsAttention }).textContent).toContain(fmt(t.installPlugins, 'bad'));

    invokeMock.mockResolvedValueOnce(HEALTHY);
    fireEvent.click(screen.getByRole('button', { name: t.recheckBtn }));

    expect(await screen.findByText(t.verdictOk)).toBeTruthy();
  });

  it('shows no old results when a run fails', async () => {
    invokeMock.mockResolvedValueOnce(HEALTHY);
    show();
    await screen.findByText(t.verdictOk);

    invokeMock.mockRejectedValueOnce({ code: 'internal', message: 'boom' });
    fireEvent.click(screen.getByRole('button', { name: t.recheckBtn }));

    expect((await screen.findByRole('alert')).textContent).toContain('boom');
    expect(screen.queryByText(t.verdictOk)).toBeNull();
  });

  it('copies the report', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    invokeMock.mockResolvedValue(HEALTHY);
    show();
    await screen.findByText(t.verdictOk);

    fireEvent.click(screen.getByRole('button', { name: t.copyReport }));

    expect(await screen.findByRole('button', { name: t.copiedReport })).toBeTruthy();
    expect(writeText.mock.calls[0][0]).toContain('PipeWire 1.4.2');
  });
});
