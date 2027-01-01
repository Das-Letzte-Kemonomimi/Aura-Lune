// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const listeners = new Set<(event: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_name: string, callback: (event: { payload: unknown }) => void) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  }),
}));

import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { openModelSettings } from '../../state/modelSettings';
import { OPEN_SETTINGS_EVENT } from '../../state/settingsNavigation';
import type { AiModelInfo } from '../../types/analysis';
import { fmt } from '../../utils/fmt';
import { ToolsSettingsView } from '../../views/settings/ToolsSettingsView';
import { AiModelList } from './AiModelList';

const loc = getTranslations('en');

const model = (id: string, name: string, installed = false): AiModelInfo => ({
  id,
  name,
  task_type: 'SoundSimilarity',
  file_path: `/models/${id}.onnx`,
  file_size: 10 * 1024 * 1024,
  sha256: '',
  license: 'Apache-2.0',
  download_url: `https://models.example/${id}.onnx`,
  is_installed: installed,
  description: name,
});

const catalogue = [model('clap_text', 'CLAP Text'), model('clap_sound', 'CLAP Music', true)];

function mockBackend() {
  let finishDownload: () => void = () => {};
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'list_ai_models') return catalogue;
    if (command === 'download_ai_model') {
      await new Promise<void>((resolve) => {
        finishDownload = resolve;
      });
    }
    return undefined;
  });
  return { finishDownload: () => finishDownload() };
}

const download = fmt(loc.aiModels.downloadBtn, 10);

describe('AI models', () => {
  beforeEach(() => listeners.clear());
  afterEach(cleanup);

  it('shows the same download in both places that list the models', async () => {
    const backend = mockBackend();
    render(
      <>
        <div data-testid="settings">
          <AiModelList loc={loc} title="Settings" />
        </div>
        <div data-testid="analysis">
          <AiModelList loc={loc} title="Analysis" />
        </div>
      </>,
    );
    const card = (place: string) => within(within(screen.getByTestId(place)).getByTestId('ai-model-clap_text'));
    await screen.findAllByTestId('ai-model-clap_text');
    await waitFor(() => expect(listeners.size).toBe(2));

    fireEvent.click(card('settings').getByRole('button', { name: download }));
    act(() => listeners.forEach((send) => send({ payload: { model_id: 'clap_text', progress: 0.4 } })));
    expect(card('analysis').getByText(fmt(loc.aiModels.downloading, 40))).toBeTruthy();

    await act(async () => backend.finishDownload());
    expect(card('settings').getByText(new RegExp(`^${loc.aiModels.installed}`))).toBeTruthy();
    expect(card('analysis').getByText(new RegExp(`^${loc.aiModels.installed}`))).toBeTruthy();
  });

  it('removes a model after asking', async () => {
    mockBackend();
    render(<AiModelList loc={loc} title="Models" />);
    const card = within(await screen.findByTestId('ai-model-clap_sound'));

    fireEvent.click(card.getByRole('button', { name: loc.aiModels.deleteModel }));
    const question = within(card.getByRole('dialog', { name: loc.aiModels.deleteModel }));
    await act(async () => {
      fireEvent.click(question.getByRole('button', { name: loc.aiModels.deleteModel }));
    });

    expect(invokeMock).toHaveBeenCalledWith('delete_ai_model', { modelId: 'clap_sound' });
    expect(card.getByRole('button', { name: download })).toBeTruthy();
  });

  it('only lets a retired model be deleted, then drops it', async () => {
    const retired = { ...model('old_model', 'Old model', true), download_url: null };
    invokeMock.mockImplementation(async (command: string) => (command === 'list_ai_models' ? [retired] : undefined));
    render(<AiModelList loc={loc} title="Models" />);
    const card = within(await screen.findByTestId('ai-model-old_model'));
    expect(card.getByText(new RegExp(loc.aiModels.unusedModel))).toBeTruthy();

    fireEvent.click(card.getByRole('button', { name: loc.aiModels.deleteModel }));
    const question = within(card.getByRole('dialog', { name: loc.aiModels.deleteModel }));
    await act(async () => {
      fireEvent.click(question.getByRole('button', { name: loc.aiModels.deleteModel }));
    });

    expect(invokeMock).toHaveBeenCalledWith('delete_ai_model', { modelId: 'old_model' });
    expect(screen.queryByTestId('ai-model-old_model')).toBeNull();
  });

  it('says why a download failed and offers it again', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'list_ai_models') return catalogue;
      throw { code: 'network', message: 'offline' };
    });
    render(<AiModelList loc={loc} title="Models" />);
    const card = within(await screen.findByTestId('ai-model-clap_text'));

    await act(async () => {
      fireEvent.click(card.getByRole('button', { name: download }));
    });

    expect(screen.getByText(fmt(loc.aiModels.downloadError, 'offline'))).toBeTruthy();
    expect(card.getByRole('button', { name: download })).toBeTruthy();
  });

  it('opens External tools at the model a feature needs', async () => {
    mockBackend();
    const opened = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, opened);
    openModelSettings('clap_text');
    window.removeEventListener(OPEN_SETTINGS_EVENT, opened);
    expect((opened.mock.calls[0][0] as CustomEvent).detail).toBe('tools');

    render(<ToolsSettingsView language="en" loc={loc} />);

    const wanted = await screen.findByTestId('ai-model-clap_text');
    expect(wanted.getAttribute('aria-current')).toBe('true');
    expect(screen.getByTestId('ai-model-clap_sound').getAttribute('aria-current')).toBeNull();
  });
});
