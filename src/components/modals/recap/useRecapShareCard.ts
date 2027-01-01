import { useCallback, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import { renderShareCardPng, shareCardFileName, type ShareCard } from './shareCard';

type ShareCardSaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; path: string }
  | { kind: 'error'; message: string };

export interface RecapShare {
  state: ShareCardSaveState;
  save: (card: ShareCard) => Promise<void>;
}

/** Draws the share card, asks where to save it and writes it through the host. */
export function useRecapShareCard(): RecapShare {
  const [state, setState] = useState<ShareCardSaveState>({ kind: 'idle' });

  const save = useCallback(async (card: ShareCard) => {
    try {
      const path = await invoke<string | null>('pick_save_destination', {
        defaultName: shareCardFileName(card.title),
        extension: 'png',
      });
      if (!path) return;
      setState({ kind: 'saving' });
      const dataBase64 = await renderShareCardPng(card);
      await invoke('save_recap_image', { path, dataBase64 });
      setState({ kind: 'saved', path });
    } catch (e: unknown) {
      setState({ kind: 'error', message: errorMessage(e) });
    }
  }, []);

  return useMemo(() => ({ state, save }), [state, save]);
}
