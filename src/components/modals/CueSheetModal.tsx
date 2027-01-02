import { useId, useState } from 'react';
import { invoke, errorMessage } from '../../api/ipc';
import { FileCode, Play, ListPlus } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import type { CueSheet, CueTrack } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { formatTime } from '../../utils/timeFormat';
import {
  Button,
  Card,
  CardOpenButton,
  FieldLabel,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  ScrollList,
  SectionHeader,
  TextArea,
  TextField,
} from '../ui';

interface CueSheetModalProps {
  currentLang: Language;
  onClose: () => void;
  onPlayCueTrack: (track: CueTrack) => void;
  onAddCueTracksToQueue: (sheet: CueSheet) => void;
}

export function CueSheetModal({ currentLang, onClose, onPlayCueTrack, onAddCueTracksToQueue }: CueSheetModalProps) {
  const loc = getTranslations(currentLang);
  const [cueContent, setCueContent] = useState('');
  const [parsedSheet, setParsedSheet] = useState<CueSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [audioTargetOverride, setAudioTargetOverride] = useState('');
  const titleId = useId();

  const handleParse = async () => {
    if (!cueContent.trim()) {
      setError(loc.cueSheet.provideContentError);
      return;
    }

    setError(null);
    setParsing(true);
    try {
      const sheet = await invoke<CueSheet>('parse_cue_sheet_content', { cueContent });
      setParsedSheet(sheet);
      setAudioTargetOverride((prev) => sheet.tracks.at(0)?.audio_file || prev);
    } catch (err: unknown) {
      setError(errorMessage(err) || loc.cueSheet.parseError);
    } finally {
      setParsing(false);
    }
  };

  const fileCount = new Set(parsedSheet?.tracks.map((track) => track.audio_file)).size;
  const hasSeveralFiles = fileCount > 1;
  const hasSharedFile = parsedSheet !== null && fileCount < parsedSheet.tracks.length;
  // The typed file name can only stand for the one file of the sheet.
  const withChosenFile = (track: CueTrack): CueTrack =>
    hasSeveralFiles ? track : { ...track, audio_file: audioTargetOverride };

  return (
    <ModalShell onClose={onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.cueSheet.title}
        subtitle={loc.cueSheet.subtitle}
        icon={<FileCode size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody>
        {!parsedSheet ? (
          <div>
            <FieldLabel htmlFor={`${titleId}-cue`}>{loc.cueSheet.pasteContent}</FieldLabel>
            <TextArea
              id={`${titleId}-cue`}
              mono
              rows={10}
              value={cueContent}
              error={error}
              onChange={(e) => {
                setCueContent(e.target.value);
                setError(null);
              }}
              placeholder={`PERFORMER "Yuki Kajiura"\nTITLE "FictionJunction OST"\nFILE "album.flac" WAVE\n  TRACK 01 AUDIO\n    TITLE "Prologue"\n    INDEX 01 00:00:00\n  TRACK 02 AUDIO\n    TITLE "Swordland"\n    INDEX 01 02:45:00`}
            />
          </div>
        ) : (
          <>
            <SectionHeader
              title={parsedSheet.album_title || loc.library.unknownAlbum}
              description={[parsedSheet.album_artist, parsedSheet.date, fmt(loc.cueSheet.tracksCount, parsedSheet.tracks.length)]
                .filter(Boolean)
                .join(' · ')}
            />
            {!hasSeveralFiles && (
              <div>
                <FieldLabel htmlFor={`${titleId}-file`}>{loc.cueSheet.audioFileLabel}</FieldLabel>
                <TextField
                  id={`${titleId}-file`}
                  mono
                  value={audioTargetOverride}
                  onChange={(e) => setAudioTargetOverride(e.target.value)}
                  placeholder="album.flac"
                />
              </div>
            )}

            <ScrollList className="flex max-h-85 min-h-32 flex-col gap-1.5">
              {parsedSheet.tracks.map((track) => (
                <Card
                  key={track.number}
                  interactive
                  padding="xs"
                  data-stationary
                  className="relative flex shrink-0 items-center gap-2.5"
                >
                  <CardOpenButton label={loc.cueSheet.playFromIndexTooltip} onClick={() => onPlayCueTrack(withChosenFile(track))} />
                  <span className="w-5.5 shrink-0 text-ui font-bold text-fg-muted tabular-nums">
                    {String(track.number).padStart(2, '0')}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-fg">{track.title}</div>
                    {track.performer && <div className="truncate text-xs text-fg-secondary">{track.performer}</div>}
                    {hasSeveralFiles && <div className="truncate text-xs text-fg-muted">{track.audio_file}</div>}
                  </div>
                  <span className="shrink-0 font-mono text-xs text-fg-muted">
                    {formatTime(track.start_offset_ms)}
                    {track.duration_ms ? ` (${formatTime(track.duration_ms)})` : ''}
                  </span>
                  <Play size={16} aria-hidden="true" className="shrink-0 text-fg-muted" />
                </Card>
              ))}
            </ScrollList>
          </>
        )}
      </ModalBody>

      {!parsedSheet ? (
        <ModalFooter>
          <Button onClick={onClose}>{loc.common.cancel}</Button>
          <Button variant="primary" busy={parsing} onClick={() => void handleParse()}>
            {loc.cueSheet.parseBtn}
          </Button>
        </ModalFooter>
      ) : (
        <ModalFooter className="justify-between">
          <Button onClick={() => setParsedSheet(null)}>{loc.cueSheet.editCue}</Button>
          <div className="flex gap-2">
            <Button onClick={onClose}>{loc.common.cancel}</Button>
            <Button
              variant="primary"
              onClick={() => {
                onAddCueTracksToQueue({ ...parsedSheet, tracks: parsedSheet.tracks.map(withChosenFile) });
                onClose();
              }}
            >
              <ListPlus />
              {hasSharedFile ? loc.library.addAlbumToQueue : loc.cueSheet.addAllToQueue}
            </Button>
          </div>
        </ModalFooter>
      )}
    </ModalShell>
  );
}
