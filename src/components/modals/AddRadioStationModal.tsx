import React, { useEffect, useId, useRef, useState } from 'react';
import { Radio, Check, Link, Tag, Upload, Trash2 } from '../ui/icons';
import { invoke, errorMessage } from '../../api/ipc';
import type { Language } from '../../i18n';
import { getTranslations } from '../../i18n';
import { Button, FieldLabel, ModalBody, ModalFooter, ModalHeader, ModalShell, TextField } from '../ui';

interface AddRadioStationModalProps {
  isOpen: boolean;
  currentLang?: Language;
  onClose: () => void;
  onSave: (station: { name: string; url: string; genre: string; coverUrl?: string }) => void;
}

export const AddRadioStationModal: React.FC<AddRadioStationModalProps> = ({
  isOpen,
  currentLang = 'pl',
  onClose,
  onSave,
}) => {
  const [name, setName] = useState<string>('');
  const [url, setUrl] = useState<string>('');
  const [genre, setGenre] = useState<string>('Anime / J-Pop');
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [isUploadingCover, setIsUploadingCover] = useState<boolean>(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const isActiveRef = useRef(isOpen);
  const id = useId();

  useEffect(() => {
    isActiveRef.current = isOpen;
    return () => {
      isActiveRef.current = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const loc = getTranslations(currentLang);

  const cleanupStagedCover = (targetUrl: string | null) => {
    if (!targetUrl) return;
    invoke('delete_radio_cover', { coverUrl: targetUrl }).catch((e: unknown) =>
      console.warn('Failed to delete staged radio cover:', errorMessage(e))
    );
  };

  const handleClose = () => {
    cleanupStagedCover(coverUrl);
    setCoverUrl(null);
    setCoverError(null);
    onClose();
  };

  const handlePickCover = async () => {
    setCoverError(null);
    try {
      const selectedPath = await invoke<string | null>('pick_image_file');
      if (!selectedPath || !isActiveRef.current) return;
      setIsUploadingCover(true);
      const storedUrl = await invoke<string>('upload_radio_cover', { filePath: selectedPath });
      if (!isActiveRef.current) {
        cleanupStagedCover(storedUrl);
        return;
      }
      if (coverUrl && coverUrl !== storedUrl) {
        cleanupStagedCover(coverUrl);
      }
      setCoverUrl(storedUrl);
    } catch (err: unknown) {
      if (isActiveRef.current) {
        setCoverError(errorMessage(err));
      }
    } finally {
      if (isActiveRef.current) {
        setIsUploadingCover(false);
      }
    }
  };

  const handleRemoveCover = () => {
    cleanupStagedCover(coverUrl);
    setCoverUrl(null);
    setCoverError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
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
    setName('');
    setUrl('');
    setGenre('Anime / J-Pop');
    setCoverUrl(null);
    setCoverError(null);
    onClose();
  };

  const isValidUrl = url.trim().startsWith('http://') || url.trim().startsWith('https://');

  return (
    <ModalShell onClose={handleClose} layer="nested" size="sm" labelledBy={`${id}-title`}>
      <ModalHeader
        titleId={`${id}-title`}
        title={loc.radio.addCustomStation}
        subtitle="Icecast / Shoutcast / Direct Audio Stream URL"
        icon={<Radio size={20} />}
        tone="cyan"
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
                    variant="tinted"
                    tone="cyan"
                    size="sm"
                    disabled={isUploadingCover}
                    onClick={handlePickCover}
                  >
                    <Upload size={14} />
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
                      <Trash2 size={14} />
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
            <Check size={16} />
            {loc.radio.addCustomStation}
          </Button>
        </ModalFooter>
      </form>
    </ModalShell>
  );
};
