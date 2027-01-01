import { useState } from 'react';
import { useAudioHealthCheck } from '../../components/modals/health-check/useAudioHealthCheck';
import { Button } from '../../components/ui';
import { Activity } from '../../components/ui/icons';
import type { Translations } from '../../i18n';
import { SettingsStep } from './SettingsStep';

interface HealthCheckStepProps {
  loc: Translations;
  onBack: () => void;
}

function HealthCheckStep({ loc, onBack }: HealthCheckStepProps) {
  const { body, actions } = useAudioHealthCheck(loc);
  const { title, subtitle } = loc.healthCheck;
  return (
    <SettingsStep loc={loc} title={title} description={subtitle} onBack={onBack} footer={actions}>
      <div className="@container flex flex-col gap-4">{body}</div>
    </SettingsStep>
  );
}

/** Opens the audio health check in place of the page it is on. */
export function HealthCheckButton({ loc }: { loc: Translations }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setIsOpen(true)}>
        <Activity /> {loc.settings.runHealthCheck}
      </Button>
      {isOpen && <HealthCheckStep loc={loc} onBack={() => setIsOpen(false)} />}
    </>
  );
}
