import React from 'react';
import { UploadCloud, X } from '../ui/icons';
import { type Translations } from '../../i18n';
import { Button, IconButton } from '../ui';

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
      className="pointer-events-auto fixed inset-0 z-124 m-4 flex cursor-pointer flex-col items-center justify-center gap-6 rounded-3xl border-3 border-dashed border-accent-pink bg-deep/95 motion-safe:animate-pulse-drop"
    >
      {/* The glow pulses through opacity alone, which the compositor animates without repainting. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-halo-2xl shadow-accent-pink/40 inset-shadow-[0_0_3rem] inset-shadow-accent-purple/30 motion-safe:animate-pulse"
      />
      {/* Close / cancel button in the top right corner */}
      <IconButton
        size="lg"
        variant="secondary"
        label={`${loc.common.cancel} (Esc)`}
        onClick={(e) => {
          e.stopPropagation();
          onDismiss();
        }}
        className="absolute top-6 right-6 rounded-full"
      >
        <X size={20} />
      </IconButton>

      <div
        onClick={(e) => e.stopPropagation()}
        className="flex size-25 items-center justify-center rounded-full bg-accent-gradient shadow-halo-2xl shadow-accent-pink/60 motion-safe:animate-bounce-drop"
      >
        <UploadCloud size={52} className="text-on-accent" />
      </div>

      <div onClick={(e) => e.stopPropagation()} className="max-w-150 px-5 text-center">
        <h2 className="mb-2.5 text-3xl font-extrabold tracking-tight text-fg text-shadow-deep">{loc.dragDrop.title}</h2>
        <p className="mb-3 text-base font-semibold text-accent-cyan">{loc.dragDrop.subtitle}</p>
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
            <X size={16} />
            {loc.common.cancel} (Esc)
          </Button>
        </div>
      </div>
    </div>
  );
};
