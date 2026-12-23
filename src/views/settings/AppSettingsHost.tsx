import { AppSettingsModal, type AppSettingsModalProps } from './AppSettingsModal';
import { useAppSettingsModalProps, type UseAppSettingsModalPropsParams } from './useAppSettingsModalProps';

export interface AppSettingsHostProps
  extends Pick<AppSettingsModalProps, 'onClose' | 'activeTab' | 'onSelectTab' | 'loc' | 'updateAvailable'> {
  params: UseAppSettingsModalPropsParams;
}

/** The settings window with the props of its pages, which are put together only while it is open. */
export function AppSettingsHost({ params, ...shell }: AppSettingsHostProps) {
  return <AppSettingsModal isOpen {...shell} {...useAppSettingsModalProps(params)} />;
}
