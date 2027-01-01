import React, { useEffect, useId, useRef, useState } from 'react';
import { Radio, Check, Link, Tag, Upload, Trash2 } from '../ui/icons';
import { invoke, errorMessage } from '../../api/ipc';
import { type Language, getTranslations } from '../../i18n';
import { Button, FieldLabel, ModalBody, ModalFooter, ModalHeader, ModalShell, TextField } from '../ui';

interface AddRadioStationModalProps {
  currentLang?: Language;
  onClose: () => void;
  onSave: (station: { name: string; url: string; genre: string; coverUrl?: string }) => void;
}

export const AddRadioStationModal: React.FC<AddRadioStationModalProps> = ({
  currentLang = 'pl',
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [genre, setGenre] = useState('Anime / J-Pop');
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const closedRef = useRef(false);
  const isClosed = () => closedRef.current;
  const id = useId();

  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
    };
  }, []);

  const loc = getTranslations(currentLang);

  const cleanupStagedCover = (targetUrl: string | null) => {
    if (!targetUrl) return;
    invoke('delete_radio_cover', { coverUrl: targetUrl }).catch((e: unknown) =>
      console.warn('Failed to delete staged radio cover:', errorMessage(e))
    );
  };

  const handleClose = () => {
    cleanupStagedCover(coverUrl);
    onClose();
  };

  const handlePickCover = async () => {
    setCoverError(null);
    try {
      const selectedPath = await invoke<string | null>('pick_image_file');
      if (!selectedPath || isClosed()) return;
      setIsUploadingCover(true);
      const storedUrl = await invoke<string>('upload_radio_cover', { filePath: selectedPath });
      if (isClosed()) {
        cleanupStagedCover(storedUrl);
        return;
      }
      if (coverUrl !== storedUrl) cleanupStagedCover(coverUrl);
      setCoverUrl(storedUrl);
    } catch (err: unknown) {
      setCoverError(errorMessage(err));
    } finally {
      setIsUploadingCover(false);
    }
  };

  const handleRemoveCover = () => {
    cleanupStagedCover(coverUrl);
    setCoverUrl(null);
    setCoverError(null);
  };

  const handleSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    if (!trimmedName || !trimmedUrl) return;

    onSave({
      name: trimmedName,
      url: trimmedUrl,
      genre: genre.trim() || 'Internet Radio',
      ...(coverUrl ? { coverUrl } : {}),
    });
    onClose();
  };

  const isValidUrl = /^https?:\/\//.test(url.trim());

  return (
    <ModalShell onClose={handleClose} layer="nested" size="sm" labelledBy={`${id}-title`}>
      <ModalHeader
        titleId={`${id}-title`}
        title={loc.radio.addCustomStation}
        subtitle={loc.radio.addStationSubtitle}
        icon={<Radio size={20} />}
        onClose={handleClose}
        closeLabel={loc.common.close}
      />

      <form onSubmit={handleSubmit} className="flex min-h-0 flex-col">
        <ModalBody className="flex flex-col gap-4">
          <div>
            <FieldLabel htmlFor={`${id}-name`}>{loc.radio.stationName}</FieldLabel>
            <TextField
              id={`${id}-name`}
              required
              autoFocus
              placeholder={loc.radio.stationNamePlaceholder}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div>
            <FieldLabel htmlFor={`${id}-url`}>{loc.radio.stationUrl}</FieldLabel>
            <TextField
              id={`${id}-url`}
              type="url"
              required
              mono
              icon={<Link size={16} />}
              placeholder="https://stream.server.org:8000/live.mp3"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            {url && !isValidUrl && (
              <span className="mt-1 block text-xs text-accent-red">{loc.radio.enterValidUrl}</span>
            )}
          </div>

          <div>
            <FieldLabel htmlFor={`${id}-genre`}>{loc.radio.stationGenre}</FieldLabel>
            <TextField
              id={`${id}-genre`}
              icon={<Tag size={16} />}
              placeholder={loc.radio.stationGenrePlaceholder}
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
            />
          </div>

          <div>
            <FieldLabel>{loc.radio.stationCover}</FieldLabel>
            <div className="flex items-center gap-3 rounded-xl border border-line bg-black/25 p-3">
              <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-black/40">
                {coverUrl ? (
                  <img src={coverUrl} alt={name || loc.radio.stationCover} className="size-full object-cover" />
                ) : (
                  <Radio size={22} className="text-fg-muted" />
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isUploadingCover}
                    onClick={handlePickCover}
                  >
                    <Upload />
                    {coverUrl ? loc.radio.changeCover : loc.radio.chooseCover}
                  </Button>
                  {coverUrl && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isUploadingCover}
                      onClick={handleRemoveCover}
                      className="text-fg-muted hover:text-accent-red"
                    >
                      <Trash2 />
                      {loc.radio.removeCover}
                    </Button>
                  )}
                </div>
                <p className="text-xs leading-snug text-fg-muted">{loc.radio.coverStoredLocallyHint}</p>
                {coverError && <span className="text-xs text-accent-red">{coverError}</span>}
              </div>
            </div>
          </div>
        </ModalBody>

        <ModalFooter>
          <Button onClick={handleClose}>{loc.common.cancel}</Button>
          <Button type="submit" variant="primary" disabled={!name.trim() || !isValidUrl || isUploadingCover}>
            <Check />
            {loc.radio.addCustomStation}
          </Button>
        </ModalFooter>
      </form>
    </ModalShell>
  );
};
