import type React from 'react';
import { useId } from 'react';
import { Button, ModalBody, ModalFooter, ModalHeader, ModalShell, Spinner } from '../../../components/ui';
import type { Translations } from '../../../i18n';

export interface DataDialogProps {
  loc: Translations;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  tone?: 'red';
  /** The action is running. */
  busy: boolean;
  /** Something is chosen that the action can work on. */
  isReady: boolean;
  confirmLabel: string;
  confirmVariant?: 'primary' | 'danger';
  onClose: () => void;
  onConfirm: () => void;
  children: React.ReactNode;
}

/** The frame of the questions on the Backup & Reset page: what to do with the data, Cancel and the action. */
export function DataDialog({
  loc,
  title,
  subtitle,
  icon,
  tone,
  busy,
  isReady,
  confirmLabel,
  confirmVariant = 'primary',
  onClose,
  onConfirm,
  children,
}: DataDialogProps) {
  const titleId = useId();
  return (
    <ModalShell onClose={onClose} layer="nested" size="sm" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={title}
        subtitle={subtitle}
        icon={icon}
        tone={tone}
        onClose={onClose}
        closeLabel={loc.common.close}
      />
      <ModalBody className="flex flex-col gap-4">{children}</ModalBody>
      <ModalFooter>
        <Button onClick={onClose}>{loc.common.cancel}</Button>
        <Button variant={confirmVariant} disabled={busy || !isReady} onClick={onConfirm}>
          {busy && <Spinner size="sm" tone="current" />}
          {confirmLabel}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}
