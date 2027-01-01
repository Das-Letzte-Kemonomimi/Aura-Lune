import type { Translations } from '../../../i18n';
import { RotateCcw, Download, Save, X, Sliders, Music } from '../../ui/icons';
import { Badge, Button, Card, IconButton, IconTile, SegmentedControl, Select, Spinner } from '../../ui';
import { fmt } from '../../../utils/fmt';
import { DEFAULT_MIX, type StemProjectStudio } from './useStemProjectStudio';

interface StemStudioHeaderProps {
  studio: StemProjectStudio;
  isPlaying: boolean;
  onSaveMix: () => void;
  onClose: () => void;
  t: Translations;
}

/** The project, its mixes, and the switch between the stems and the original track. */
export function StemStudioHeader({ studio, isPlaying, onSaveMix, onClose, t }: StemStudioHeaderProps) {
  const { project } = studio;
  return (
    <Card padding="none" className="mb-3 flex items-center justify-between px-5 py-3">
      <div className="flex items-center gap-3.5">
        <IconTile>
          <Sliders size={22} />
        </IconTile>
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-bold text-fg">{project?.title ?? t.stems.loadingProject}</h2>
            {project?.status === 'separating' && (
              <Badge tone="amber">
                <Spinner size="sm" />
                {fmt(t.stems.statusSeparating, Math.round(project.progress * 100))}
              </Badge>
            )}
          </div>
          <p className="text-ui text-fg-secondary">
            {project?.artist} • {project?.album} • {fmt(t.stems.instrumentTracksCount, studio.mix.channels.length)}
          </p>
        </div>
      </div>

      {/* Mix management, live A/B listening and return to the track */}
      <div className="flex items-center gap-2.5">
        {/* Live A/B comparison: the original master or the stem mix */}
        <SegmentedControl
          label={t.stems.listenSourceLabel}
          value={studio.isOriginalMode ? 'original' : 'stems'}
          onChange={(source) => void (source === 'original' ? studio.switchToOriginal() : studio.switchToStems(isPlaying))}
          items={[
            { value: 'original', icon: <Music size={13} />, label: t.stems.originalMaster },
            { value: 'stems', icon: <Sliders size={13} />, label: t.stems.liveStemMix, ariaLabel: t.stems.switchToStemsTooltip },
          ]}
        />

        {/* Return to the original track and close the studio */}
        <Button variant="secondary" onClick={onClose} title={t.stems.returnToOriginalCloseTooltip}>
          <RotateCcw />
          {t.stems.returnToTrack}
        </Button>

        <Select
          aria-label={t.stems.mixSelectLabel}
          value={studio.activeMixName}
          options={[
            { value: DEFAULT_MIX, label: t.stems.defaultMix },
            ...studio.mixes.map((m) => ({ value: m.name, label: m.name })),
          ]}
          onChange={studio.loadMix}
          className="w-auto"
        />

        <Button onClick={onSaveMix} title={t.stems.saveMixTooltip}>
          <Save />
          {t.stems.saveMix}
        </Button>

        <Button onClick={studio.exportZip} title={t.stems.exportZipTooltip}>
          <Download />
          {t.stems.exportZip}
        </Button>

        <IconButton label={t.stems.closeStudio} onClick={onClose}>
          <X />
        </IconButton>
      </div>
    </Card>
  );
}
