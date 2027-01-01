import { createContext, type Dispatch, type SetStateAction } from 'react';

/** A step that is open in place of a settings page. */
export interface OpenStep {
  onBack: () => void;
  /** Its action is running, so nothing may leave it. */
  busy: boolean;
  /** What had the focus before, usually the button that opened it. */
  opener: Element | null;
}

export interface SettingsStepHost {
  /** Where a step is drawn: over the page, which stays as it was. */
  slot: HTMLElement | null;
  setStep: Dispatch<SetStateAction<OpenStep | null>>;
}

/** Given by the settings window to the pages in it. */
export const SettingsStepContext = createContext<SettingsStepHost>({ slot: null, setStep: () => {} });
