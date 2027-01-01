import type React from 'react';
import { use, useId, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconButton, ModalBody, ModalFooter } from '../../components/ui';
import { ArrowLeft } from '../../components/ui/icons';
import { useStableCallback } from '../../hooks/useStableCallback';
import type { Translations } from '../../i18n';
import { SettingsStepContext } from './settingsStepContext';

export interface SettingsStepProps {
  loc: Translations;
  title: string;
  description?: string;
  /** Its action is running: the step cannot be left. */
  busy?: boolean;
  onBack: () => void;
  /** The buttons below the scrolling content. */
  footer: React.ReactNode;
  children: React.ReactNode;
}

/**
 * A question or task that takes the place of a settings page, because no dialog opens over the
 * settings window. The Back button and Escape return to the page.
 */
export function SettingsStep({ loc, title, description, busy = false, onBack, footer, children }: SettingsStepProps) {
  const titleId = useId();
  const { slot, setStep } = use(SettingsStepContext);
  // Read while rendering: the Back button takes the focus as soon as it is there.
  const [opener] = useState(() => document.activeElement);
  const goBack = useStableCallback(onBack);

  useLayoutEffect(() => setStep({ onBack: goBack, busy, opener }), [setStep, goBack, busy, opener]);
  // Only its own entry: another step may already have taken the place.
  useLayoutEffect(() => () => setStep((open) => (open?.onBack === goBack ? null : open)), [setStep, goBack]);

  if (!slot) return null;
  return createPortal(
    <section aria-labelledby={titleId} className="absolute inset-0 flex flex-col motion-safe:animate-fade-in">
      <ModalBody className="p-4 sm:p-6">
        <div className="mx-auto flex w-full max-w-200 flex-col gap-5">
          <div className="flex items-center gap-3">
            <IconButton variant="secondary" label={loc.common.back} autoFocus disabled={busy} onClick={goBack}>
              <ArrowLeft />
            </IconButton>
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-bold text-fg">
                {title}
              </h2>
              {description && <p className="mt-0.5 text-ui text-fg-secondary">{description}</p>}
            </div>
          </div>
          {children}
        </div>
      </ModalBody>
      <ModalFooter>{footer}</ModalFooter>
    </section>,
    slot,
  );
}
