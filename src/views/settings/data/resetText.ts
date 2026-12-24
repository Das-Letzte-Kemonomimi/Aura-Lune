import type { Translations } from '../../../i18n';
import type { ResetAction } from '../../../types/maintenance';
import { fmt } from '../../../utils/fmt';

export interface ResetText {
  /** The name in the list. */
  title: string;
  /** The question's heading. */
  heading: string;
  desc: string;
  stays: string;
}

/** The wording of one reset. A part is named and described as in the backup dialogs. */
export function resetText(action: ResetAction, { maintenance: t, backup }: Translations): ResetText {
  const stays = t.stays[action];
  if (action === 'rebuild') return { title: t.rebuildTitle, heading: t.rebuildTitle, desc: t.rebuildDesc, stays };
  if (action === 'everything') {
    return { title: t.everythingTitle, heading: t.everythingTitle, desc: t.everythingDesc, stays };
  }
  const { title, desc } = backup.parts[action];
  return { title, heading: fmt(t.resetTitle, title), desc, stays };
}
