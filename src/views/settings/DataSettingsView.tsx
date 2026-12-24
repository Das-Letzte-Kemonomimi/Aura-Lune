import { Save } from '../../components/ui/icons';
import { BackupGroup, type BackupGroupProps } from './data/BackupGroup';
import { SettingsPage } from './SettingsPage';

export type DataSettingsViewProps = BackupGroupProps;

/** Backup & Data. */
export function DataSettingsView(props: DataSettingsViewProps) {
  return (
    <SettingsPage title={props.loc.settings.nav.data} icon={<Save />}>
      <BackupGroup {...props} />
    </SettingsPage>
  );
}
