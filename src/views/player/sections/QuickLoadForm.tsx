import React from 'react';
import { Music, X } from '../../../components/ui/icons';
import { errorMessage, invoke } from '../../../api/ipc';
import type { SampleTrackDto } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { Button, IconButton, TextField } from '../../../components/ui';

type QuickLoadFormProps = Pick<PlayerViewProps, 'loc' | 'filePath' | 'setFilePath' | 'handleLoadFile' | 'showMessage'> & {
  onClose: () => void;
};

const SINE_WAV = 'tests/fixtures/test_sine_440hz.wav';
const SINE_OPUS = 'tests/fixtures/test_sine_440hz.opus';

/** Plays a file by its path, or the bundled sample song. */
export const QuickLoadForm: React.FC<QuickLoadFormProps> = ({ loc, filePath, setFilePath, handleLoadFile, showMessage, onClose }) => {
  const loadAndClose = (path: string) => {
    setFilePath(path);
    void handleLoadFile(path);
    onClose();
  };
  const loadSample = async () => {
    try {
      const sample = await invoke<SampleTrackDto | null>('get_sample_track');
      if (sample) {
        setFilePath(sample.path);
        void handleLoadFile(sample.path);
      }
    } catch (e: unknown) {
      showMessage(errorMessage(e), true);
    }
    onClose();
  };

  return (
    <>
      <div className="flex items-center justify-between">
        <span className="text-ui font-bold text-fg">{loc.player.quickLoadTitle}</span>
        <IconButton size="sm" label={loc.common.close} onClick={onClose}>
          <X />
        </IconButton>
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void handleLoadFile(filePath || '');
          onClose();
        }}
      >
        <TextField
          mono
          aria-label={loc.player.quickLoadTitle}
          value={filePath || ''}
          onChange={(e) => setFilePath(e.target.value)}
          placeholder={SINE_WAV}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="primary">
          {loc.player.load}
        </Button>
      </form>

      <div>
        <span className="mb-1.5 block text-xs text-fg-secondary">{loc.player.testSamples}</span>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={loadSample} className="flex-1">
            <Music />
            Skrzydła Białe
          </Button>
          {import.meta.env.DEV && (
            <>
              <Button size="sm" onClick={() => loadAndClose(SINE_WAV)} className="flex-1">
                WAV 440 Hz
              </Button>
              <Button size="sm" onClick={() => loadAndClose(SINE_OPUS)} className="flex-1">
                Opus 48 kHz
              </Button>
            </>
          )}
        </div>
      </div>
    </>
  );
};
