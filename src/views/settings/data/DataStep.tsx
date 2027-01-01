import { Button } from '../../../components/ui';
import { SettingsStep, type SettingsStepProps } from '../SettingsStep';

export interface DataStepProps extends Omit<SettingsStepProps, 'footer' | 'busy'> {
  /** The action is running. */
  busy: boolean;
  /** Something is chosen that the action can work on. */
  isReady: boolean;
  confirmLabel: string;
  confirmVariant?: 'primary' | 'danger';
  onConfirm: () => void;
}

/** The frame of the questions on the Backup & Reset page: what to do with the data, Cancel and the action. */
export function DataStep({ isReady, confirmLabel, confirmVariant = 'primary', onConfirm, ...step }: DataStepProps) {
  return (
    <SettingsStep
      {...step}
      footer={
        <>
          <Button disabled={step.busy} onClick={step.onBack}>
            {step.loc.common.cancel}
          </Button>
          <Button variant={confirmVariant} busy={step.busy} disabled={!isReady} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
