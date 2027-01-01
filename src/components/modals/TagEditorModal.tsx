import { useEffect, useId, useState } from 'react';
import { invoke, errorMessage } from '../../api/ipc';
import { Save, Tag as TagIcon, AlertCircle, Sparkles } from '../ui/icons';
import { type Language, type Translations, getTranslations } from '../../i18n';
import type { TrackFingerprintMatch, TrackMetadata, TrackRecord } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { formatBytes } from '../../utils/fileSizeFormat';
import {
  Badge,
  Button,
  Callout,
  Card,
  FieldLabel,
  LoadingBlock,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  OptionCard,
  ScrollList,
  TextArea,
  TextField,
  type TextFieldProps,
} from '../ui';

interface TagEditorModalProps {
  track: Pick<TrackRecord, 'id' | 'path' | 'format' | 'bit_depth' | 'sample_rate' | 'channels' | 'file_size'>;
  currentLang: Language;
  onClose: () => void;
  onSaveSuccess: () => void;
}

/** The tags as typed: every field is text, and an empty one removes the tag. */
type TagForm = Record<keyof TrackMetadata, string>;

/** Without the file's own tags there is no form, because saving an empty one would remove them. */
type Loading = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; form: TagForm };

const textOf = (value: string | number | null) => value?.toString() ?? '';

const toForm = (tags: TrackMetadata): TagForm => ({
  title: tags.title,
  artist: tags.artist,
  album: textOf(tags.album),
  album_artist: textOf(tags.album_artist),
  year: textOf(tags.year),
  genre: textOf(tags.genre),
  composer: textOf(tags.composer),
  track_no: textOf(tags.track_no),
  track_total: textOf(tags.track_total),
  disc_no: textOf(tags.disc_no),
  disc_total: textOf(tags.disc_total),
  comment: textOf(tags.comment),
});

/** Attributes of a field that needs more than spaces. */
const notBlank = { required: true, pattern: '.*\\S.*' };

const textTag = (value: string) => value.trim() || null;

const numberTag = (value: string) => {
  const number = parseInt(value, 10);
  return Number.isNaN(number) ? null : number;
};

const toTags = (form: TagForm): TrackMetadata => ({
  title: form.title.trim(),
  artist: form.artist.trim(),
  album: textTag(form.album),
  album_artist: textTag(form.album_artist),
  year: numberTag(form.year),
  genre: textTag(form.genre),
  composer: textTag(form.composer),
  track_no: numberTag(form.track_no),
  track_total: numberTag(form.track_total),
  disc_no: numberTag(form.disc_no),
  disc_total: numberTag(form.disc_total),
  comment: textTag(form.comment),
});

/** The form with what an AcoustID match knows; the rest keeps its text. */
const withMatch = (form: TagForm, match: TrackFingerprintMatch): TagForm => ({
  ...form,
  title: match.title,
  artist: match.artist,
  album: match.album || form.album,
  album_artist: match.album_artist || form.album_artist,
  year: textOf(match.year) || form.year,
  track_no: textOf(match.track_no) || form.track_no,
  track_total: textOf(match.track_total) || form.track_total,
  disc_no: textOf(match.disc_no) || form.disc_no,
});

interface FingerprintMatchesProps {
  matches: readonly TrackFingerprintMatch[];
  onPick: (match: TrackFingerprintMatch) => void;
  loc: Translations;
}

/** What AcoustID found. The first match is in the form already; another one can be picked. */
function FingerprintMatches({ matches, onPick, loc }: FingerprintMatchesProps) {
  const [selected, setSelected] = useState(0);
  return (
    <>
      <Callout tone="green" role="status" icon={<Sparkles />}>
        {matches.length === 0
          ? loc.tagEditor.acoustIdNotFound
          : fmt(loc.tagEditor.acoustIdIdentified, matches[0].artist, matches[0].title, matches[0].score)}
      </Callout>
      {matches.length > 1 && (
        <Card variant="inset" padding="sm" className="flex flex-col gap-2">
          <h3 className="label-caps">{fmt(loc.tagEditor.selectReleaseCandidate, matches.length)}</h3>
          <ScrollList className="flex max-h-35 flex-col gap-1.5">
            {matches.map((match, index) => (
              <OptionCard
                orientation="row"
                key={match.release_mbid || index}
                pressed={selected === index}
                onClick={() => {
                  setSelected(index);
                  onPick(match);
                }}
                className="shrink-0 rounded-lg px-3 py-2 text-ui"
              >
                <span className="mr-2.5 truncate">
                  <strong>{match.title}</strong> — {[match.artist, match.album, match.year].filter(Boolean).join(' · ')}
                </span>
                <Badge tone={match.score >= 80 ? 'green' : 'amber'} mono className="shrink-0">
                  {fmt(loc.tagEditor.matchScore, match.score)}
                </Badge>
              </OptionCard>
            ))}
          </ScrollList>
        </Card>
      )}
    </>
  );
}

export function TagEditorModal({ track, currentLang, onClose, onSaveSuccess }: TagEditorModalProps) {
  const loc = getTranslations(currentLang);
  const titleId = useId();
  const formId = useId();
  const [loading, setLoading] = useState<Loading>({ status: 'loading' });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The first tag that could not be saved as typed, until something is edited. */
  const [refused, setRefused] = useState<string | null>(null);
  const [identifying, setIdentifying] = useState(false);
  const [matches, setMatches] = useState<TrackFingerprintMatch[] | null>(null);

  const edit = (change: (form: TagForm) => TagForm) => {
    setRefused(null);
    setLoading((prev) => (prev.status === 'ready' ? { status: 'ready', form: change(prev.form) } : prev));
  };

  const handleIdentifyFingerprint = async () => {
    setIdentifying(true);
    setError(null);
    setMatches(null);
    try {
      const found = await invoke<TrackFingerprintMatch[]>('identify_track_fingerprint', { path: track.path });
      setMatches(found);
      if (found.length > 0) edit((form) => withMatch(form, found[0]));
    } catch (err: unknown) {
      setError(errorMessage(err) || loc.tagEditor.acoustIdError);
    } finally {
      setIdentifying(false);
    }
  };

  const readError = loc.tagEditor.readError;
  useEffect(() => {
    let cancelled = false;
    setLoading({ status: 'loading' });
    setError(null);
    invoke<TrackMetadata>('get_track_metadata', { path: track.path })
      .then((tags) => {
        if (!cancelled) setLoading({ status: 'ready', form: toForm(tags) });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoading({ status: 'failed' });
        setError(errorMessage(err) || readError);
      });
    return () => {
      cancelled = true;
    };
  }, [track.path, loadAttempt, readError]);

  const handleSave = async (form: TagForm) => {
    setSaving(true);
    setError(null);
    try {
      await invoke('update_track_metadata', { trackId: track.id, path: track.path, meta: toTags(form) });
      onSaveSuccess();
      onClose();
    } catch (err: unknown) {
      setSaving(false);
      setError(errorMessage(err) || loc.tagEditor.saveError);
    }
  };

  const handleSubmit = (e: React.SubmitEvent<HTMLFormElement>, form: TagForm) => {
    e.preventDefault();
    // Asks the inputs themselves: a number that cannot be read has an empty value, which would remove the tag.
    const invalid = e.currentTarget.querySelector<HTMLInputElement>('input:invalid');
    if (!invalid) return handleSave(form);
    setRefused(invalid.name);
    invalid.focus();
  };

  /** The name and value of one tag and how it changes, for its input. */
  const bind = (form: TagForm, tag: keyof TagForm) => ({
    name: tag,
    value: form[tag],
    onChange: (e: { target: { value: string } }) => {
      const { value } = e.target;
      edit((prev) => ({ ...prev, [tag]: value }));
    },
  });

  const field = (form: TagForm, tag: keyof TagForm, label: string, { className, ...props }: TextFieldProps = {}) => (
    <div className={className}>
      <FieldLabel htmlFor={`${formId}-${tag}`}>{label}</FieldLabel>
      <TextField id={`${formId}-${tag}`} {...bind(form, tag)} {...props} />
    </div>
  );

  /** "Number / total" (track 3 / 12, disc 1 / 2). */
  const numberPair = (
    form: TagForm,
    tag: 'track_no' | 'disc_no',
    totalTag: 'track_total' | 'disc_total',
    label: string,
    totalPlaceholder: string,
  ) => (
    <div>
      <FieldLabel htmlFor={`${formId}-${tag}`}>{label}</FieldLabel>
      <div className="flex items-center gap-2">
        <TextField
          id={`${formId}-${tag}`}
          type="number"
          min={1}
          {...bind(form, tag)}
          aria-invalid={refused === tag || undefined}
          placeholder="1"
          className="flex-1"
        />
        <span aria-hidden="true" className="text-fg-muted">
          /
        </span>
        <TextField
          type="number"
          min={1}
          aria-label={fmt(loc.tagEditor.totalOf, label)}
          {...bind(form, totalTag)}
          aria-invalid={refused === totalTag || undefined}
          placeholder={totalPlaceholder}
          className="flex-1"
        />
      </div>
      {(refused === tag || refused === totalTag) && (
        <p role="alert" className="mt-1 text-xs text-accent-red">
          {loc.tagEditor.invalidNumber}
        </p>
      )}
    </div>
  );

  // Audio properties shown above the form; unknown ones are left out.
  const specs: [string, string][] = [[loc.library.format, track.format.toUpperCase() || 'AUDIO']];
  if (track.bit_depth) specs.push([loc.library.colBitDepth, fmt(loc.trackStatsModal.bitDepth, track.bit_depth)]);
  if (track.sample_rate) specs.push([loc.library.colSampleRate, fmt(loc.trackStatsModal.khz, (track.sample_rate / 1000).toFixed(1))]);
  if (track.channels) {
    specs.push([
      loc.library.colChannels,
      track.channels === 2 ? loc.trackStatsModal.stereoChannels : fmt(loc.trackStatsModal.channels, track.channels),
    ]);
  }
  specs.push([loc.library.sortFileSize, track.file_size ? formatBytes(track.file_size) : '-']);

  return (
    <ModalShell onClose={onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.tagEditor.title}
        subtitle={
          <span className="block truncate" title={track.path}>
            {track.path}
          </span>
        }
        icon={<TagIcon size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody>
        {/* Audio format of the file, and AcoustID identification */}
        <Card variant="inset" padding="row" className="flex flex-wrap items-center justify-between gap-3">
          <dl className="flex flex-wrap gap-3.5 text-ui text-fg-secondary">
            {specs.map(([label, value]) => (
              <div key={label} className="flex gap-1">
                <dt className="text-fg-muted">{label}:</dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>

          <Button
            onClick={() => void handleIdentifyFingerprint()}
            busy={identifying}
            disabled={loading.status !== 'ready' || saving}
            title={loc.tagEditor.acoustIdTooltip}
          >
            <Sparkles />
            {loc.tagEditor.identifyAcoustId}
          </Button>
        </Card>

        {matches && (
          <FingerprintMatches
            matches={matches}
            onPick={(match) => edit((form) => withMatch(form, match))}
            loc={loc}
          />
        )}

        {error && (
          <Callout tone="danger" icon={<AlertCircle />}>
            {error}
          </Callout>
        )}

        {loading.status === 'loading' && <LoadingBlock label={loc.tagEditor.reading} />}
        {loading.status === 'failed' && (
          <div className="flex justify-center py-10">
            <Button onClick={() => setLoadAttempt((n) => n + 1)}>{loc.stats.retry}</Button>
          </div>
        )}
        {loading.status === 'ready' && (
          <form
            id={formId}
            onSubmit={(e) => void handleSubmit(e, loading.form)}
            noValidate
            className="grid grid-cols-2 gap-4"
          >
            {field(loading.form, 'title', loc.tagEditor.trackTitle, {
              className: 'col-span-2',
              ...notBlank,
              error: refused === 'title' ? loc.tagEditor.emptyTitleArtistError : null,
            })}
            {field(loading.form, 'artist', loc.tagEditor.artist, {
              ...notBlank,
              error: refused === 'artist' ? loc.tagEditor.emptyTitleArtistError : null,
            })}
            {field(loading.form, 'album_artist', loc.tagEditor.albumArtist, { placeholder: loading.form.artist })}
            {field(loading.form, 'album', loc.tagEditor.albumTitle, { className: 'col-span-2' })}
            {field(loading.form, 'composer', loc.tagEditor.composer, {
              className: 'col-span-2',
              placeholder: loc.tagEditor.composerPlaceholder,
            })}
            {field(loading.form, 'year', loc.tagEditor.year, {
              type: 'number',
              min: 1000,
              max: 9999,
              placeholder: '2024',
              error: refused === 'year' ? loc.tagEditor.invalidYear : null,
            })}
            {field(loading.form, 'genre', loc.tagEditor.genre, { placeholder: loc.tagEditor.genrePlaceholder })}
            {numberPair(loading.form, 'track_no', 'track_total', loc.tagEditor.trackNumber, '12')}
            {numberPair(loading.form, 'disc_no', 'disc_total', loc.tagEditor.discNumber, '1')}
            <div className="col-span-2">
              <FieldLabel htmlFor={`${formId}-comment`}>{loc.tagEditor.comment}</FieldLabel>
              <TextArea
                id={`${formId}-comment`}
                rows={2}
                {...bind(loading.form, 'comment')}
                placeholder={loc.tagEditor.commentPlaceholder}
                className="resize-none"
              />
            </div>
          </form>
        )}
      </ModalBody>

      <ModalFooter>
        <Button onClick={onClose} disabled={saving}>
          {loc.common.cancel}
        </Button>
        <Button type="submit" form={formId} variant="primary" busy={saving} disabled={loading.status !== 'ready'}>
          <Save />
          {loc.tagEditor.saveToFile}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}
