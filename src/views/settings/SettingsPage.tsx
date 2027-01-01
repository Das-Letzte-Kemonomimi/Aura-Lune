import type React from 'react';
import { PageHeader } from '../../components/ui';

export interface SettingsPageProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  /** Buttons aligned to the right of the heading. */
  actions?: React.ReactNode;
  children: React.ReactNode;
}

/** Column that every settings tab renders in: a heading, then evenly spaced groups. */
export function SettingsPage({ title, description, icon, actions, children }: SettingsPageProps) {
  return (
    <div className="mx-auto flex w-full max-w-200 flex-col gap-6">
      <PageHeader title={title} description={description} icon={icon} actions={actions} />
      {children}
    </div>
  );
}
