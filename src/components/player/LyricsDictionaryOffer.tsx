import React from 'react';
import type { Translations } from '../../i18n';
import { useAiModels } from '../../hooks/useAiModels';
import { LYRICS_DICTIONARY_ID } from '../../state/modelSettings';
import { toMegabytes } from '../../utils/fileSizeFormat';
import { fmt } from '../../utils/fmt';
import { Button, Callout, IconButton, ProgressBar } from '../ui';
import { Download, X } from '../ui/icons';

/** Offers the dictionary that furigana and the romaji of kanji need. */
export const LyricsDictionaryOffer: React.FC<{ loc: Translations; onDismiss: () => void }> = ({ loc, onDismiss }) => {
  const { models, downloads, error, download } = useAiModels();
  const dictionary = models?.find((model) => model.id === LYRICS_DICTIONARY_ID);
  if (!dictionary) return null;
  const progress = downloads[dictionary.id];
  const size = toMegabytes(dictionary.file_size);

  return (
    <Callout className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2.5">
      <div className="min-w-0 flex-1 basis-60 text-fg-secondary">
        {loc.lyricsView.dictionaryOffer}
        {error && (
          <div role="alert" className="text-accent-red">
            {error.during === 'download' ? fmt(loc.aiModels.downloadError, error.message) : error.message}
          </div>
        )}
      </div>
      {progress === undefined ? (
        <Button variant="secondary" size="sm" onClick={() => void download(dictionary.id)}>
          <Download /> {fmt(loc.aiModels.downloadBtn, size)}
        </Button>
      ) : (
        <ProgressBar value={progress * 100} label={dictionary.name} className="w-35" />
      )}
      <IconButton size="sm" label={loc.common.close} onClick={onDismiss}>
        <X />
      </IconButton>
    </Callout>
  );
};
