import type { Translations } from '../../../i18n';
import type { AutoEqProfile } from '../../../utils/autoEqDatabase';

/** The gains and preamp that get applied (the profile's own, or fitted to the engine). */
export interface AppliedSettings {
  bands: number[];
  preampDb: number;
}

/** What the modal shell hands to each catalog pane (built-in and online). */
export interface AutoEqPaneProps {
  loc: Translations;
  applyPreamp: boolean;
  onApplyPreampChange: (value: boolean) => void;
  /** Fit the ten gains to the engine's real filters (see `graphicEqMatch`). */
  matchEngine: boolean;
  onMatchEngineChange: (value: boolean) => void;
  /** Id of the profile applied from this dialog, if any. */
  appliedId: string | null;
  onApply: (profile: AutoEqProfile, settings: AppliedSettings) => void;
  onResetFlat: () => void;
}
