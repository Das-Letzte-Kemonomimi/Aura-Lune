import { HelpCircle } from '../../../ui/icons';
import type { TopItem } from '../../../../types/recap';
import { Reveal } from '../stage/Kinetic';

export interface RankListProps {
  items: TopItem[];
  /** The line under each name (plays, share, artist). */
  detail: (item: TopItem) => string | null;
  /** Hide #1 behind a question mark: the next slide reveals it. */
  hideFirst?: boolean;
  /** Text of the hidden #1 row. */
  mysteryLabel?: string;
}

/** The ranks of a countdown, numbered 1..5; they enter from #5 up, so #1 lands last. */
export function RankList({ items, detail, hideFirst = false, mysteryLabel }: RankListProps) {
  const shown = items.slice(0, 5);
  return (
    <ol className="flex w-full max-w-lg flex-col gap-2.5 p-0 text-left">
      {shown.map((item, i) => {
        const mystery = hideFirst && i === 0;
        return (
          <li key={`${item.name}-${i}`}>
            <Reveal step={(shown.length - i) * 2} effect="slide" className="flex items-center gap-4 rounded-2xl bg-black/25 p-2.5 pr-4 backdrop-blur-sm">
              <span className="w-10 text-center text-4xl font-black tabular-nums text-white/90">{i + 1}</span>
              {mystery ? (
                <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-white/15" aria-hidden="true">
                  <HelpCircle size={28} />
                </span>
              ) : item.cover_path ? (
                <img src={item.cover_path} alt="" className="size-14 shrink-0 rounded-xl object-cover shadow-panel" />
              ) : (
                <span className="size-14 shrink-0 rounded-xl bg-white/10" aria-hidden="true" />
              )}
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-xl font-extrabold text-white">{mystery ? mysteryLabel : item.name}</span>
                {!mystery && detail(item) && <span className="truncate text-ui text-white/75">{detail(item)}</span>}
              </span>
            </Reveal>
          </li>
        );
      })}
    </ol>
  );
}
