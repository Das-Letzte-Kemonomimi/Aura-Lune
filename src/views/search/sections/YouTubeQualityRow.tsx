import React, { useId } from 'react';
import { Select, type SelectOption } from '../../../components/ui';
import type { YouTubeStreamQuality } from '../../../types/integrations';
import type { SearchCopy } from '../searchCopy';

export interface YouTubeQualityRowProps {
  copy: SearchCopy;
  value: YouTubeStreamQuality;
  disabled?: boolean;
  onChange: (quality: YouTubeStreamQuality) => Promise<unknown>;
}

/** Stream quality choice inside the YouTube Music provider card. */
export const YouTubeQualityRow: React.FC<YouTubeQualityRowProps> = ({
  copy,
  value,
  disabled,
  onChange,
}) => {
  const id = useId();
  const options: readonly SelectOption<YouTubeStreamQuality>[] = [
    { value: 'best', label: copy.youtubeQualityBest },
    { value: 'balanced', label: copy.youtubeQualityBalanced },
    { value: 'data_saver', label: copy.youtubeQualityDataSaver },
  ];

  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-black/25 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="font-semibold text-fg">
          {copy.youtubeQualityLabel}
        </label>
        <Select
          id={id}
          size="sm"
          align="end"
          className="w-auto min-w-56"
          value={value}
          options={options}
          disabled={disabled}
          onChange={(quality) => void onChange(quality)}
        />
      </div>
      <p className="text-fg-muted">{copy.youtubeQualityHint}</p>
    </div>
  );
};
