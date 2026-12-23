import React, { useCallback, useState } from 'react';
import { SpectrumVisualizer } from '../../../components/player/SpectrumVisualizer';
import { Button, IconButton, Popover } from '../../../components/ui';
import { LayoutGrid, Maximize2, Minimize2 } from '../../../components/ui/icons';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';
import { useVisualizerMode } from '../../../hooks/useVisualizerMode';
import { cn } from '../../../utils/cn';
import type { PlayerViewProps } from '../PlayerView';
import { VisualizerGallery } from './VisualizerGallery';

export interface PlayerVisualizerProps {
  loc: PlayerViewProps['loc'];
  language: PlayerViewProps['language'];
  isPlaying: boolean;
  isLarge: boolean;
  onToggleLarge: () => void;
}

/** Visualizer on the display: a click shows the next one, the name opens all of them running live. */
export const PlayerVisualizer: React.FC<PlayerVisualizerProps> = React.memo(({ loc, language, isPlaying, isLarge, onToggleLarge }) => {
  const { mode, setMode, showNext } = useVisualizerMode();
  const [galleryOpen, setGalleryOpen] = useState(false);
  const closeGallery = useCallback(() => setGalleryOpen(false), []);
  const titled = useShortcutTitle(loc);
  const name = loc.dsp.visualizerModes[mode];
  const sizeLabel = isLarge ? loc.player.smallerVisualizer : loc.player.largerVisualizer;

  return (
    <div
      className={cn(
        'relative transition-[height] duration-200 motion-reduce:transition-none',
        isLarge ? 'h-52' : 'h-26 short:h-16',
      )}
    >
      <button
        type="button"
        data-stationary
        onClick={showNext}
        aria-label={`${name}. ${loc.shortcuts.nextVisualizer}`}
        title={titled('nextVisualizer', loc.shortcuts.nextVisualizer)}
        className="block size-full rounded-xl text-left"
      >
        <SpectrumVisualizer isPlaying={isPlaying} currentLang={language} minimal className="h-full" />
      </button>
      <div className="absolute top-1.5 right-1.5 z-1 flex items-center gap-1">
        <Popover
          open={galleryOpen}
          onClose={closeGallery}
          fixed
          maxHeightPx={560}
          align="end"
          role="dialog"
          label={loc.player.allVisualizers}
          className="w-148 max-w-[calc(100vw-2rem)]"
          trigger={
            <Button
              size="xs"
              data-stationary
              aria-haspopup="dialog"
              aria-expanded={galleryOpen}
              title={loc.player.allVisualizers}
              onClick={() => setGalleryOpen((open) => !open)}
              className="h-6 bg-deep/80 px-2 hover:bg-deep"
            >
              {name}
              <LayoutGrid />
            </Button>
          }
        >
          <VisualizerGallery
            loc={loc}
            mode={mode}
            isPlaying={isPlaying}
            onSelect={(next) => {
              setMode(next);
              closeGallery();
            }}
          />
        </Popover>
        <IconButton
          size="xs"
          data-stationary
          label={sizeLabel}
          aria-pressed={isLarge}
          onClick={onToggleLarge}
          className="bg-deep/80 text-fg hover:bg-deep"
        >
          {isLarge ? <Minimize2 /> : <Maximize2 />}
        </IconButton>
      </div>
    </div>
  );
});

PlayerVisualizer.displayName = 'PlayerVisualizer';
