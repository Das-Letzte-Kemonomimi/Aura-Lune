import React from 'react';
import type { DspEngineType } from '../../../types/player';
import type { DspStudioViewProps } from '../DspStudioView';
import { Callout, Card, Chip, OptionCard, SectionHeader, type Tone } from '../../../components/ui';
import { Cpu, Info } from '../../../components/ui/icons';

type DspEngineSelectorProps = Pick<
  DspStudioViewProps,
  'loc' | 'status' | 'handleEngineChange' | 'dspBlockSize' | 'handleSetDspBlockSize'
>;

const DEFAULT_BLOCK_SIZE = 2048;
const BLOCK_SIZES = [1024, DEFAULT_BLOCK_SIZE, 4096] as const;

/** Engine cards (Bypass / Rubber Band R2 and R3 / SoundTouch), the block size and the Bypass notice. */
export const DspEngineSelector: React.FC<DspEngineSelectorProps> = ({
  dspBlockSize,
  handleEngineChange,
  handleSetDspBlockSize,
  loc,
  status,
}) => {
  const engines: { id: DspEngineType; title: string; desc: string; tone: Tone }[] = [
    { id: 'Bypass', title: loc.dsp.bypass, desc: loc.dsp.bypassDesc, tone: 'green' },
    { id: 'RubberBand', title: loc.dsp.rubberband, desc: loc.dsp.rubberbandDesc, tone: 'cyan' },
    { id: 'RubberBandR3', title: loc.dsp.rubberbandR3, desc: loc.dsp.rubberbandR3Desc, tone: 'cyan' },
    { id: 'SoundTouch', title: loc.dsp.soundtouch, desc: loc.dsp.soundtouchDesc, tone: 'cyan' },
  ];

  return (
    <Card variant="panel">
      <SectionHeader icon={<Cpu />} title={loc.dsp.engine} />

      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(--spacing(55),1fr))] gap-3">
        {engines.map((e) => (
          <OptionCard key={e.id} pressed={status.engine === e.id} tone={e.tone} onClick={() => handleEngineChange(e.id)}>
            <span className="text-md font-bold text-fg">{e.title}</span>
            <span className="text-xs leading-snug text-fg-secondary">{e.desc}</span>
          </OptionCard>
        ))}
      </div>

      <Card variant="inset" padding="row" className="mt-4 flex flex-wrap items-center justify-between gap-2.5 text-ui text-fg-secondary">
        <span>
          {loc.dsp.blockBufferLabel}{' '}
          <strong className="text-fg tabular-nums">
            {dspBlockSize} {loc.settings.dspBlockSizeFrames}
          </strong>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {BLOCK_SIZES.map((size) => (
            <Chip key={size} size="xs" pressed={dspBlockSize === size} onClick={() => handleSetDspBlockSize(size)}>
              {size === DEFAULT_BLOCK_SIZE ? loc.settings.dspBlockSizeDefaultLabel : size}
            </Chip>
          ))}
        </div>
      </Card>

      {status.engine === 'Bypass' && (
        <Callout tone="green" icon={<Info />} className="mt-4 leading-snug">
          {loc.dsp.bypassActiveNotice}
        </Callout>
      )}
    </Card>
  );
};
