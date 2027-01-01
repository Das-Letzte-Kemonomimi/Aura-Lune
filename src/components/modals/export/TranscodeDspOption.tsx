import { Wand2 } from '../../ui/icons';
import { Badge, ToggleCard } from '../../ui';
import type { ExportFormProps } from './ExportForm';

/** Renders with the pitch, speed, reverb and equalizer of the player. */
export function TranscodeDspOption({ loc, transcode, status, reverbEnabled, reverbLevel }: ExportFormProps) {
  const pitch = status.pitch_semitones;
  return (
    <ToggleCard
      icon={<Wand2 size={20} />}
      tone="cyan"
      title={loc.settings.transcodeApplyDsp}
      description={loc.settings.transcodeApplyDspDesc}
      checked={transcode.transcodeApplyDsp}
      onChange={transcode.setTranscodeApplyDsp}
    >
      {transcode.transcodeApplyDsp && (
        <div className="flex flex-wrap gap-2">
          <Badge tone="cyan" mono>
            Pitch: {pitch > 0 ? '+' : ''}
            {pitch.toFixed(1)} st
          </Badge>
          <Badge tone="cyan" mono>
            Tempo: {status.tempo_ratio.toFixed(2)}x
          </Badge>
          <Badge tone="cyan" mono>
            Speed: {status.rate_ratio.toFixed(2)}x
          </Badge>
          {reverbEnabled && (
            <Badge tone="cyan" mono>
              Reverb: {Math.round(reverbLevel * 100)}%
            </Badge>
          )}
        </div>
      )}
    </ToggleCard>
  );
}
