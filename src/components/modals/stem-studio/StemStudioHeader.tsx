import { useRef, useState } from 'react';
import type { Translations } from '../../../i18n';
import { Download, Save, Sliders, Music } from '../../ui/icons';
import { Button, DoneCheck, ModalHeader, Popover, SegmentedControl, Select, TextField } from '../../ui';
import { fmt } from '../../../utils/fmt';
import { DEFAULT_MIX, type StemProjectStudio } from './useStemProjectStudio';

interface StemStudioHeaderProps {
  titleId: string;
  studio: StemProjectStudio;
  isPlaying: boolean;
  onClose: () => void;
  t: Translations;
}

/** The project, its mixes, and the switch between the stems and the original track. */
export function StemStudioHeader({ titleId, studio, isPlaying, onClose, t }: StemStudioHeaderProps) {
  const { project } = studio;
  const isSeparating = project?.status === 'separating';
  // Only who waited for the separation is told that it ended.
  const [waited, setWaited] = useState(false);
  if (isSeparating && !waited) setWaited(true);

  return (
    <ModalHeader
      titleId={titleId}
      title={project?.title ?? t.stems.loadingProject}
      subtitle={
        project && `${project.artist} · ${project.album} · ${fmt(t.stems.instrumentTracksCount, studio.mix.channels.length)}`
      }
      icon={<Sliders size={20} />}
      onClose={onClose}
      closeLabel={t.stems.closeStudio}
      actions={
        <>
          {(isSeparating || (waited && project?.status === 'ready')) && (
            <span className="flex items-center gap-2 text-ui text-fg-secondary tabular-nums">
              <DoneCheck done={!isSeparating} />
              {isSeparating ? fmt(t.stems.statusSeparating, Math.round(project.progress * 100)) : t.stems.separationDone}
            </span>
          )}

          {/* Live A/B comparison: the original master or the stem mix */}
          <SegmentedControl
            label={t.stems.listenSourceLabel}
            value={studio.isOriginalMode ? 'original' : 'stems'}
            onChange={(source) => void (source === 'original' ? studio.switchToOriginal() : studio.switchToStems(isPlaying))}
            items={[
              { value: 'original', icon: <Music size={14} />, label: t.stems.originalMaster },
              { value: 'stems', icon: <Sliders size={14} />, label: t.stems.liveStemMix, ariaLabel: t.stems.switchToStemsTooltip },
            ]}
          />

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

          <SaveMixButton onSave={studio.saveMix} t={t} />

          <Button busy={studio.isExporting} onClick={() => void studio.exportZip()} title={t.stems.exportZipTooltip}>
            <Download /> {t.stems.exportZip}
          </Button>
        </>
      }
    />
  );
}

/** Asks for the name of the mix in a panel under the button. */
function SaveMixButton({ onSave, t }: { onSave: StemProjectStudio['saveMix']; t: Translations }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const save = async () => {
    if (saving || !name.trim()) return;
    setSaving(true);
    setError(null);
    const failure = await onSave(name.trim());
    setSaving(false);
    setError(failure);
    if (failure) return;
    setName('');
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      fixed
      align="end"
      role="dialog"
      label={t.stems.saveMixTitle}
      className="w-72 p-4"
      trigger={
        <Button
          ref={triggerRef}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={t.stems.saveMixTooltip}
          onClick={() => setOpen(!open)}
        >
          <Save /> {t.stems.saveMix}
        </Button>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <TextField
          autoFocus
          aria-label={t.stems.saveMixTitle}
          placeholder={t.stems.mixNamePlaceholder}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={error}
        />
        <div className="mt-3 flex justify-end">
          <Button type="submit" variant="primary" size="sm" busy={saving} disabled={!name.trim()}>
            {t.stems.saveMix}
          </Button>
        </div>
      </form>
    </Popover>
  );
}
