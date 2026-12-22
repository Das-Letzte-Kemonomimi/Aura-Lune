import React from 'react';
import type { PlayerViewProps } from '../PlayerView';
import { Sparkles } from '../../../components/ui/icons';
import { Chip, ToolGroup } from '../../../components/ui';

export type PlayerQuickDspVibesProps = Pick<PlayerViewProps, 'activeDspVibe' | 'handleApplyDspVibe'> & {
  t: PlayerViewProps['loc'];
};

type Vibe = Parameters<PlayerViewProps['handleApplyDspVibe']>[0];
type Loc = PlayerViewProps['loc'];

const VIBES: readonly { id: Vibe; label: (t: Loc) => string; desc: (t: Loc) => string }[] = [
  { id: 'nightcore', label: (t) => t.quickVibes.nightcore, desc: (t) => t.quickVibes.nightcoreDesc },
  { id: 'slowed', label: (t) => t.quickVibes.slowed, desc: (t) => t.quickVibes.slowedDesc },
  { id: 'vocal', label: (t) => t.quickVibes.vocal, desc: (t) => t.quickVibes.vocalDesc },
  { id: 'bass', label: (t) => t.quickVibes.bass, desc: (t) => t.quickVibes.bassDesc },
  { id: 'flat', label: (t) => t.quickVibes.flat, desc: (t) => t.quickVibes.flatDesc },
];

// Memo: the section does not depend on the playback position, so it does not render on every status frame.
export const PlayerQuickDspVibes: React.FC<PlayerQuickDspVibesProps> = React.memo(({
  activeDspVibe,
  handleApplyDspVibe,
  t,
}) => (
  <ToolGroup label={t.quickVibes.label} className="flex items-center gap-2.5 py-1.5 pr-1.5 pl-3">
    <span className="flex shrink-0 items-center gap-1.5 label-caps text-xxs">
      <Sparkles size={12} />
      {t.quickVibes.label}
    </span>
    <div aria-hidden="true" className="h-4 w-px shrink-0 bg-white/10" />
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
      {VIBES.map((v) => (
        <Chip
          key={v.id}
          tone="cyan"
          pressed={activeDspVibe === v.id}
          onClick={() => handleApplyDspVibe(v.id)}
          title={v.desc(t)}
          className="rounded-full px-3 py-1"
        >
          {v.label(t)}
        </Chip>
      ))}
    </div>
  </ToolGroup>
));
