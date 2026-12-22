import React, { useEffect, useState } from 'react';
import {
  Layers,
  ListMusic,
  Mic2,
  Minimize2,
  Music,
  Palette,
  Pin,
  PinOff,
  Radio,
  Sparkles,
  Zap,
} from '../../../components/ui/icons';
import { invoke } from '../../../api/ipc';
import { Badge, Button, Chip, IconButton, MenuDivider, MenuItem, Popover } from '../../../components/ui';
import type { Tone } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { useLiveSelector } from '../../../state/livePlayback';
import type { ChordSegment, TrackChordsData } from '../../../types/analysis';
import type { AmbienceMode } from '../../../components/player/ambienceModes';
import { isBitPerfect, processingStageNames } from '../../../utils/bitPerfect';
import { cn } from '../../../utils/cn';
import { usePlatformCapabilities } from '../../../utils/platform';
import {
  findActiveChord,
  type BigScreenAmbientSpectrum,
  type BigScreenBackdropMode,
  type BigScreenSidePanel,
} from './bigScreenModel';
import type { BigScreenDspVibe, BigScreenViewProps } from './bigScreenTypes';

const QUICK_VIBES: readonly {
  id: BigScreenDspVibe;
  tone: Tone;
  label: (t: Translations) => string;
  desc: (t: Translations) => string;
}[] = [
  { id: 'nightcore', tone: 'pink', label: (t) => t.quickVibes.nightcore, desc: (t) => t.quickVibes.nightcoreDesc },
  { id: 'slowed', tone: 'amber', label: (t) => t.quickVibes.slowed, desc: (t) => t.quickVibes.slowedDesc },
  { id: 'vocal', tone: 'purple', label: (t) => t.quickVibes.vocal, desc: (t) => t.quickVibes.vocalDesc },
  { id: 'bass', tone: 'cyan', label: (t) => t.quickVibes.bass, desc: (t) => t.quickVibes.bassDesc },
  { id: 'flat', tone: 'green', label: (t) => t.quickVibes.flat, desc: (t) => t.quickVibes.flatDesc },
];

/** Cached-only chord indicator: never runs chord detection, and only re-renders when the active chord string changes. */
const BigScreenLiveChordBadge: React.FC<{
  trackId: number | null | undefined;
  isRadioStream: boolean;
  fallbackChord?: string;
  title: string;
}> = React.memo(({ trackId, isRadioStream, fallbackChord, title }) => {
  const [chords, setChords] = useState<readonly ChordSegment[]>([]);

  useEffect(() => {
    let active = true;
    setChords([]);
    if (!trackId || isRadioStream) return;
    void (async () => {
      try {
        const cached = await invoke<TrackChordsData | null>('get_cached_chords', { trackId });
        if (active && cached?.chords?.length) {
          setChords(cached.chords);
        }
      } catch {
        // Silently ignore missing cache or unsupported mock results.
      }
    })();
    return () => {
      active = false;
    };
  }, [trackId, isRadioStream]);

  const liveChord = useLiveSelector((s) =>
    chords.length > 0 ? findActiveChord(chords, s.positionMs) : null,
  );
  const displayChord = liveChord ?? fallbackChord;
  if (!displayChord) return null;

  return (
    <Badge
      size="md"
      tone="pink"
      mono
      title={title}
      className="gap-1.5 text-sm font-extrabold shadow-halo shadow-accent-pink/40"
    >
      <Music size={14} /> {displayChord}
    </Badge>
  );
});

export type BigScreenHudProps = Pick<
  BigScreenViewProps,
  | 'trackId'
  | 'isRadioStream'
  | 'format'
  | 'engine'
  | 'processingStages'
  | 'dspCombination'
  | 'activeDspVibe'
  | 'pitchSemitones'
  | 'tempoRatio'
  | 'currentChord'
  | 'onCreateStemProject'
  | 'onApplyDspVibe'
  | 'onOpenAudioPathModal'
  | 'onClose'
> & {
  showHud: boolean;
  pinHud: boolean;
  onTogglePinHud: () => void;
  t: Translations;
  sidePanel: BigScreenSidePanel;
  onSelectSidePanel: (panel: BigScreenSidePanel) => void;
  backdropMode: BigScreenBackdropMode;
  onSelectBackdropMode: (mode: BigScreenBackdropMode) => void;
  ambienceMode: AmbienceMode;
  ambienceEnabled: boolean;
  onToggleAmbienceEnabled: () => void;
  ambientSpectrum: BigScreenAmbientSpectrum;
  onToggleAmbientSpectrum: () => void;
  onPopoverOpenChange?: (open: boolean) => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onFocusCapture?: () => void;
  onBlurCapture?: (e: React.FocusEvent<HTMLDivElement>) => void;
};

export const BigScreenHud: React.FC<BigScreenHudProps> = React.memo(({
  trackId,
  isRadioStream = false,
  format,
  engine,
  processingStages,
  dspCombination,
  activeDspVibe = null,
  pitchSemitones,
  tempoRatio,
  currentChord,
  onCreateStemProject,
  onApplyDspVibe,
  onOpenAudioPathModal,
  onClose,
  showHud,
  pinHud,
  onTogglePinHud,
  t,
  sidePanel,
  onSelectSidePanel,
  backdropMode,
  onSelectBackdropMode,
  ambienceMode,
  ambienceEnabled,
  onToggleAmbienceEnabled,
  ambientSpectrum,
  onToggleAmbientSpectrum,
  onPopoverOpenChange,
  onPointerEnter,
  onPointerLeave,
  onFocusCapture,
  onBlurCapture,
}) => {
  const [vibesOpen, setVibesOpen] = useState(false);
  const [cinemaOpen, setCinemaOpen] = useState(false);
  const caps = usePlatformCapabilities();

  useEffect(() => {
    onPopoverOpenChange?.(vibesOpen || cinemaOpen);
  }, [vibesOpen, cinemaOpen, onPopoverOpenChange]);

  const bitPerfect = isBitPerfect({ processing_stages: processingStages });
  const stageNames = processingStageNames(t, processingStages);
  const audioPathTitle = stageNames.length
    ? `${t.player.audioPathInspectorTooltip}\n${t.audioPath.activeStages}: ${stageNames.join(', ')}`
    : t.player.audioPathInspectorTooltip;

  const hasDspMod = Boolean(
    dspCombination
      ? dspCombination.hasTempo || dspCombination.hasRate || dspCombination.hasPitch
      : Math.abs(pitchSemitones) > 0.05 || Math.abs(tempoRatio - 1.0) > 0.02,
  );
  const speedRatio = dspCombination ? dspCombination.totalSpeedRatio : tempoRatio;
  const totalPitch = dspCombination ? dspCombination.totalPitchSemitones : pitchSemitones;
  const dspSummaryParts = [
    Math.abs(speedRatio - 1.0) > 0.005 ? `${speedRatio.toFixed(2)}x` : null,
    Math.abs(totalPitch) > 0.05 ? `${totalPitch > 0 ? '+' : ''}${totalPitch.toFixed(1)}st` : null,
  ].filter(Boolean);

  return (
    <div
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
      className={cn(
        'absolute inset-x-0 top-0 z-20 flex flex-wrap items-center justify-between gap-2.5 border-b border-line bg-ink/70 px-[clamp(1rem,3vw,2.5rem)] py-2.5 backdrop-blur-md transition-opacity duration-300',
        showHud ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      {/* Left cluster: fidelity pill, full DSP badge, cached live chord */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="tinted"
          tone={bitPerfect ? 'green' : 'cyan'}
          size="sm"
          onClick={onOpenAudioPathModal}
          disabled={!onOpenAudioPathModal}
          title={audioPathTitle}
          className="rounded-full px-3"
        >
          <Radio size={14} />
          {caps.audio_backend_label} {bitPerfect ? t.player.bitPerfect : 'Hi-Fi'} • {engine || format || 'FLAC'}
        </Button>

        {hasDspMod && (
          <Badge
            size="md"
            tone="purple"
            mono
            title={
              dspCombination
                ? `DSP (${dspCombination.engine}): Σ Speed ${dspCombination.totalSpeedRatio.toFixed(2)}x, Σ Pitch ${dspCombination.totalPitchSemitones > 0 ? '+' : ''}${dspCombination.totalPitchSemitones.toFixed(2)}st`
                : undefined
            }
          >
            <Zap size={12} />
            DSP {dspSummaryParts.join(' • ') || `${tempoRatio.toFixed(2)}x`}
          </Badge>
        )}

        <BigScreenLiveChordBadge
          trackId={trackId}
          isRadioStream={isRadioStream}
          fallbackChord={currentChord}
          title={t.player.currentChord}
        />
      </div>

      {/* Right cluster: Quick Vibes, Cinema Settings, Stem CTA, Side Panels, Pin HUD, Close */}
      <div className="flex flex-wrap items-center gap-2">
        {onApplyDspVibe && (
          <Popover
            open={vibesOpen}
            onClose={() => setVibesOpen(false)}
            align="end"
            label={t.quickVibes.label}
            trigger={
              <Chip
                size="md"
                tone="purple"
                pressed={activeDspVibe != null || vibesOpen}
                aria-haspopup="menu"
                aria-expanded={vibesOpen}
                onClick={() => setVibesOpen((o) => !o)}
                title={t.quickVibes.label}
              >
                <Sparkles />
                {t.quickVibes.label}
              </Chip>
            }
          >
            {QUICK_VIBES.map((v) => (
              <MenuItem
                key={v.id}
                selected={activeDspVibe === v.id}
                title={v.desc(t)}
                onClick={() => {
                  void onApplyDspVibe(v.id);
                  setVibesOpen(false);
                }}
              >
                {v.label(t)}
              </MenuItem>
            ))}
          </Popover>
        )}

        <Popover
          open={cinemaOpen}
          onClose={() => setCinemaOpen(false)}
          align="end"
          label={t.bigScreen.cinemaSettings}
          trigger={
            <Chip
              size="md"
              tone="cyan"
              pressed={cinemaOpen}
              aria-haspopup="menu"
              aria-expanded={cinemaOpen}
              onClick={() => setCinemaOpen((o) => !o)}
              title={`${t.bigScreen.cinemaSettings} (${t.bigScreen.shortcutsHint})`}
            >
              <Palette />
              {t.bigScreen.cinemaSettings}
            </Chip>
          }
        >
          <div className="px-2.5 py-1 text-2xs font-bold tracking-wider text-fg-muted uppercase">
            {t.bigScreen.backdrop}
          </div>
          <MenuItem
            selected={backdropMode === 'cover-aura'}
            onClick={() => {
              onSelectBackdropMode('cover-aura');
              setCinemaOpen(false);
            }}
          >
            {t.bigScreen.backdropCoverAura}
          </MenuItem>
          <MenuItem
            selected={backdropMode === 'wallpaper'}
            onClick={() => {
              onSelectBackdropMode('wallpaper');
              setCinemaOpen(false);
            }}
          >
            {t.bigScreen.backdropWallpaper}
          </MenuItem>
          <MenuItem
            selected={backdropMode === 'void'}
            onClick={() => {
              onSelectBackdropMode('void');
              setCinemaOpen(false);
            }}
          >
            {t.bigScreen.backdropVoid}
          </MenuItem>
          <MenuDivider />
          <MenuItem
            selected={ambienceEnabled && ambienceMode !== 'off'}
            disabled={ambienceMode === 'off'}
            onClick={() => onToggleAmbienceEnabled()}
          >
            {t.bigScreen.ambienceFx}
          </MenuItem>
          <MenuItem
            selected={ambientSpectrum === 'ribbon'}
            onClick={() => onToggleAmbientSpectrum()}
          >
            {t.bigScreen.ambientSpectrum}
          </MenuItem>
        </Popover>

        {onCreateStemProject && (
          <Button
            variant="tinted"
            tone="pink"
            size="md"
            onClick={onCreateStemProject}
            title={t.bigScreen.createStemProject}
          >
            <Layers />
            {t.bigScreen.stemProject}
          </Button>
        )}

        <Chip
          size="md"
          tone="pink"
          pressed={sidePanel === 'karaoke'}
          onClick={() => onSelectSidePanel(sidePanel === 'karaoke' ? 'none' : 'karaoke')}
          title={t.karaoke.buttonTitle}
        >
          <Sparkles />
          {t.karaoke.button}
        </Chip>

        <Chip
          size="md"
          tone="purple"
          pressed={sidePanel === 'lyrics'}
          onClick={() => onSelectSidePanel(sidePanel === 'lyrics' ? 'none' : 'lyrics')}
        >
          <Mic2 />
          {t.nav.lyrics}
        </Chip>

        <Chip
          size="md"
          tone="cyan"
          pressed={sidePanel === 'queue'}
          onClick={() => onSelectSidePanel(sidePanel === 'queue' ? 'none' : 'queue')}
        >
          <ListMusic />
          {t.bigScreen.upNext}
        </Chip>

        <IconButton
          size="md"
          variant={pinHud ? 'primary' : 'secondary'}
          aria-pressed={pinHud}
          label={pinHud ? t.bigScreen.unpinHud : t.bigScreen.pinHud}
          title={`${pinHud ? t.bigScreen.unpinHud : t.bigScreen.pinHud} (H)`}
          onClick={onTogglePinHud}
        >
          {pinHud ? <Pin /> : <PinOff />}
        </IconButton>

        <Button size="md" onClick={onClose} title={`${t.common.close} (Esc / F11)`}>
          <Minimize2 />
          {t.common.close} (Esc)
        </Button>
      </div>
    </div>
  );
});
