import React from 'react';
import { BarChart3, FileAudio, FolderOpen, Heart, Radio, X } from '../../../components/ui/icons';
import { errorMessage, invoke } from '../../../api/ipc';
import { basenameOf } from '../../../utils/exportPaths';
import { isBitPerfect, processingStageNames } from '../../../utils/bitPerfect';
import { usePlatformCapabilities } from '../../../utils/platform';
import type { PlaybackStatus, SampleTrackDto, TrackRecord } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { Badge, Button, Chip, IconButton, Popover, TextField, ToolGroup } from '../../../components/ui';

export type PlayerToolbarProps = Pick<
  PlayerViewProps,
  'setIsAudioPathModalOpen' | 'loc' | 'setIsQuickLoadOpen' | 'isQuickLoadOpen' | 'filePath' | 'setFilePath' | 'handleLoadFile' | 'currentPlayingTrack' | 'setStatsModalTrack' | 'handleToggleFavorite' | 'handleOpenContainingFolder'
> & {
  status: PlaybackStatus;
};

const SINE_WAV = 'tests/fixtures/test_sine_440hz.wav';
const SINE_OPUS = 'tests/fixtures/test_sine_440hz.opus';

/** Stand-in record for the stats modal when the playing track is not in the library. */
function trackForStats(status: PlaybackStatus, filePath: string | null, unknownArtist: string): TrackRecord {
  const current = status.current_track;
  const fallbackTitle = filePath ? basenameOf(filePath) || 'Auralune Audio Player' : 'Auralune Audio Player';
  return {
    id: current?.track_id || 0,
    title: current?.title || fallbackTitle,
    artist: current?.artist || unknownArtist,
    album_artist: current?.artist || null,
    album_id: null,
    disc_no: null,
    track_no: null,
    bit_depth: null,
    file_size: 0,
    modified_time: 0,
    path: current?.uri || filePath || '',
    duration_ms: status.duration_ms || 0,
    format: 'AUDIO',
    sample_rate: 44100,
    channels: 2,
    play_count: 0,
    last_played_at: null,
  };
}

// Memo: the section does not depend on the playback position, so it does not render on every status frame.
export const PlayerToolbar: React.FC<PlayerToolbarProps> = React.memo(({
  currentPlayingTrack,
  filePath,
  handleLoadFile,
  handleOpenContainingFolder,
  handleToggleFavorite,
  isQuickLoadOpen,
  loc,
  setFilePath,
  setIsAudioPathModalOpen,
  setIsQuickLoadOpen,
  setStatsModalTrack,
  status,
}) => {
  const bitPerfect = isBitPerfect(status);
  const stageNames = processingStageNames(loc, status.processing_stages);
  const audioPathTitle = stageNames.length
    ? `${loc.player.audioPathInspectorTooltip}\n${loc.audioPath.activeStages}: ${stageNames.join(', ')}`
    : loc.player.audioPathInspectorTooltip;
  const stateLabel =
    status.state === 'Playing'
      ? loc.player.statePlaying
      : status.state === 'Paused'
        ? loc.player.statePaused
        : loc.player.stateStopped;
  const stateTone = status.state === 'Playing' ? 'green' : status.state === 'Paused' ? 'amber' : 'neutral';
  const favorite = Boolean(currentPlayingTrack?.is_favorite);
  const location = currentPlayingTrack?.path || status.current_track?.uri || filePath || '';

  const close = () => setIsQuickLoadOpen(false);
  const loadAndClose = (path: string) => {
    setFilePath(path);
    handleLoadFile(path);
    close();
  };
  const caps = usePlatformCapabilities();
  const loadSample = async () => {
    try {
      const sample = await invoke<SampleTrackDto | null>('get_sample_track');
      if (sample) {
        setFilePath(sample.path);
        handleLoadFile(sample.path);
      }
    } catch (e: unknown) {
      console.warn('Failed to load sample track Skrzydła Białe:', errorMessage(e));
    }
    close();
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      {/* Left zone above the cover: audio path readout paired with playback state */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="tinted"
          tone={bitPerfect ? 'green' : 'cyan'}
          size="sm"
          onClick={() => setIsAudioPathModalOpen(true)}
          className="rounded-full px-3"
          title={audioPathTitle}
        >
          <Radio /> {caps.audio_backend_label} {bitPerfect ? loc.player.bitPerfect : 'Hi-Fi'} • {status.engine}
        </Button>
        <Badge shape="pill" tone={stateTone} size="sm" className="tracking-wider uppercase">
          {stateLabel}
        </Badge>
      </div>

      {/* Unified utility capsule: quick-load file popover + favorite, track stats and containing folder */}
      <ToolGroup className="flex shrink-0 items-center gap-1">
        <Popover
          open={isQuickLoadOpen}
          onClose={close}
          role="dialog"
          label={loc.player.quickLoadTitle}
          align="end"
          className="w-108 max-w-[calc(100vw-2rem)] gap-3 p-4"
          trigger={
            <Chip
              pressed={isQuickLoadOpen}
              onClick={() => setIsQuickLoadOpen(!isQuickLoadOpen)}
              title={loc.player.quickLoadHint}
              aria-haspopup="dialog"
              className="h-8 rounded-xl border-transparent bg-transparent px-2.5 text-xs"
            >
              <FileAudio />
              {loc.player.openFile}
            </Chip>
          }
        >
          <div className="flex items-center justify-between">
            <span className="text-ui font-bold text-fg">{loc.player.quickLoadTitle}</span>
            <IconButton size="sm" label={loc.common.close} onClick={close}>
              <X />
            </IconButton>
          </div>

          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              handleLoadFile(filePath || '');
              close();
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
            <span className="mb-1.5 block text-xs text-fg-muted">{loc.player.testSamples}</span>
            <div className="flex flex-wrap gap-2">
              <Button variant="tinted" tone="pink" size="sm" onClick={loadSample} className="flex-1">
                🌸 Skrzydła Białe
              </Button>
              {import.meta.env.DEV && (
                <>
                  <Button size="sm" onClick={() => loadAndClose(SINE_WAV)} className="flex-1">
                    WAV 440 Hz
                  </Button>
                  <Button variant="tinted" tone="cyan" size="sm" onClick={() => loadAndClose(SINE_OPUS)} className="flex-1">
                    Opus 48 kHz
                  </Button>
                </>
              )}
            </div>
          </div>
        </Popover>

        <div aria-hidden="true" className="h-4 w-px shrink-0 bg-white/10" />

        {currentPlayingTrack && (
          <Chip
            pressed={favorite}
            onClick={(e) => handleToggleFavorite(currentPlayingTrack.id, e)}
            aria-label={favorite ? loc.player.favoriteRemove : loc.player.favoriteAdd}
            title={favorite ? loc.player.favoriteRemove : loc.player.favoriteAdd}
            className="size-8 rounded-xl p-0"
          >
            <Heart fill={favorite ? 'currentColor' : 'none'} />
          </Chip>
        )}

        <Button
          variant="ghost"
          size="sm"
          onClick={() => setStatsModalTrack(currentPlayingTrack ?? trackForStats(status, filePath, loc.player.unknownArtist))}
          title={loc.player.trackStats}
          className="h-8 rounded-xl px-2.5 text-accent-amber hover:text-accent-amber"
        >
          <BarChart3 />
          <span className="font-mono tabular-nums">{currentPlayingTrack?.play_count || 0}</span>
          <span className="text-fg-muted">{loc.player.plays}</span>
        </Button>

        {location && (
          <IconButton
            size="toolbar"
            variant="secondary"
            label={loc.queue.openContainingFolder}
            onClick={(e) => handleOpenContainingFolder(location, e)}
            className="text-accent-cyan"
          >
            <FolderOpen />
          </IconButton>
        )}
      </ToolGroup>
    </div>
  );
});
