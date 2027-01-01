import { useId } from 'react';
import type { Translations } from '../../i18n';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '../ui';
import { Activity } from '../ui/icons';
import { useAudioHealthCheck } from './health-check/useAudioHealthCheck';

interface AudioHealthCheckModalProps {
  loc: Translations;
  onClose: () => void;
}

/** The health check opened from outside Settings, which shows it as a step of its own. */
export function AudioHealthCheckModal({ loc, onClose }: AudioHealthCheckModalProps) {
  const titleId = useId();
  const { body, actions } = useAudioHealthCheck(loc);

  return (
    <ModalShell onClose={onClose} layer="system" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.healthCheck.title}
        subtitle={loc.healthCheck.subtitle}
        icon={<Activity size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />
      <ModalBody className="@container">{body}</ModalBody>
      <ModalFooter>{actions}</ModalFooter>
    </ModalShell>
  );
}
