import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { aiModelsStore, modelDownloadsStore } from '../state/settingsData';
import { useSnapshot } from '../state/snapshotStore';
import type { AiModelInfo } from '../types/analysis';
import { useTauriEvent } from './useTauriEvent';

export const MODEL_DOWNLOAD_PROGRESS_EVENT = 'auralune://model-download-progress';

interface ModelDownloadProgress {
  model_id: string;
  /** 0–1; 1 means downloaded and verified. */
  progress: number;
}

export interface AiModelError {
  during: 'load' | 'download' | 'delete';
  message: string;
}

function setInstalled(id: string, installed: boolean) {
  aiModelsStore.set((list) => list?.map((m) => (m.id === id ? { ...m, is_installed: installed } : m)) ?? null);
}

function endDownload(id: string) {
  modelDownloadsStore.set(({ [id]: _ended, ...others }) => others);
}

/**
 * The AI model catalogue with download and removal, shared by Music analysis → AI models and
 * Settings → External tools.
 */
export function useAiModels() {
  const models = useSnapshot(aiModelsStore);
  const downloads = useSnapshot(modelDownloadsStore);
  const [error, setError] = useState<AiModelError | null>(null);

  useEffect(() => {
    invoke<AiModelInfo[]>('list_ai_models').then(aiModelsStore.set, (e: unknown) =>
      setError({ during: 'load', message: errorMessage(e) }),
    );
  }, []);

  useTauriEvent<ModelDownloadProgress>(MODEL_DOWNLOAD_PROGRESS_EVENT, ({ model_id, progress }) => {
    if (progress >= 1) {
      setInstalled(model_id, true);
      endDownload(model_id);
      return;
    }
    // Only while the request is open: a late event must not bring a finished bar back.
    modelDownloadsStore.set((current) => (model_id in current ? { ...current, [model_id]: progress } : current));
  });

  const download = useCallback(async (id: string) => {
    if (id in modelDownloadsStore.get()) return;
    setError(null);
    modelDownloadsStore.set((current) => ({ ...current, [id]: 0.01 }));
    try {
      await invoke('download_ai_model', { modelId: id });
      setInstalled(id, true);
    } catch (e: unknown) {
      setError({ during: 'download', message: errorMessage(e) });
    } finally {
      endDownload(id);
    }
  }, []);

  const remove = useCallback(async (id: string) => {
    setError(null);
    try {
      await invoke('delete_ai_model', { modelId: id });
      setInstalled(id, false);
    } catch (e: unknown) {
      setError({ during: 'delete', message: errorMessage(e) });
    }
  }, []);

  return { models, downloads, error, download, remove };
}
