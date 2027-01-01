import React from 'react';
import { UploadCloud, X } from '../ui/icons';
import { type Translations } from '../../i18n';
import { Button } from '../ui';

export interface DragDropOverlayProps {
  isDraggingOver: boolean;
  onDismiss: () => void;
  loc: Translations;
}

const SUPPORTED_FORMATS = ['FLAC', 'MP3', 'OGG', 'OPUS', 'WAV', 'M4A', 'AAC', 'ALAC'];

export const DragDropOverlay: React.FC<DragDropOverlayProps> = ({
  isDraggingOver,
  onDismiss,
  loc,
}) => {
  if (!isDraggingOver) return null;

  return (
    <div
      onClick={onDismiss}
      className="pointer-events-auto fixed inset-0 z-124 m-4 flex cursor-pointer flex-col items-center justify-center gap-6 rounded-2xl border-3 border-dashed border-accent-pink bg-deep/95 motion-safe:animate-pulse-drop"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex size-25 items-center justify-center rounded-full bg-accent-pink/20 text-accent-pink motion-safe:animate-bounce-drop"
      >
        <UploadCloud size={52} />
      </div>

      <div onClick={(e) => e.stopPropagation()} className="max-w-150 px-5 text-center">
        <h2 className="mb-2.5 text-3xl font-extrabold tracking-tight text-fg">{loc.dragDrop.title}</h2>
        <p className="mb-3 text-base font-semibold text-fg-secondary">{loc.dragDrop.subtitle}</p>
        <div className="mb-4 inline-flex flex-wrap justify-center gap-2 rounded-xl border border-line bg-white/5 px-4 py-2">
          {SUPPORTED_FORMATS.map((fmt) => (
            <span key={fmt} className="font-mono text-xs font-bold text-fg-secondary">
              {fmt}
            </span>
          ))}
        </div>
        <div>
          <Button
            size="lg"
            onClick={(e) => {
              e.stopPropagation();
              onDismiss();
            }}
          >
            <X />
            {loc.common.cancel} (Esc)
          </Button>
        </div>
      </div>
    </div>
  );
};
