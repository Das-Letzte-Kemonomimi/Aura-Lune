import React, { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '../../api/ipc';
import { Save, Download, Upload, Check, Copy } from '../../components/ui/icons';
import { Button, SettingRow, SettingsGroup, TextArea } from '../../components/ui';
import type { Translations } from '../../i18n';
import { SettingsPage } from './SettingsPage';

export interface DataSettingsViewProps {
  loc: Translations;
  onExportBackup: () => void;
  onImportBackup: () => void;
  jsonExportContent: string;
  onExportTheme: () => void;
  jsonImportContent: string;
  onJsonImportContentChange: (content: string) => void;
  onImportTheme: () => void;
}

/** Backup & Data: profile backup and theme JSON import / export. */
export const DataSettingsView: React.FC<DataSettingsViewProps> = ({
  loc,
  onExportBackup,
  onImportBackup,
  jsonExportContent,
  onExportTheme,
  jsonImportContent,
  onJsonImportContentChange,
  onImportTheme,
}) => {
  const [copiedJson, setCopiedJson] = useState<boolean>(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const handleCopyJson = () => {
    if (!jsonExportContent) return;
    navigator.clipboard
      .writeText(jsonExportContent)
      .then(() => {
        setCopiedJson(true);
        if (copiedTimerRef.current !== null) {
          clearTimeout(copiedTimerRef.current);
        }
        copiedTimerRef.current = setTimeout(() => {
          setCopiedJson(false);
          copiedTimerRef.current = null;
        }, 2000);
      })
      .catch((e: unknown) => console.warn('Failed to copy the exported profile:', errorMessage(e)));
  };

  return (
    <SettingsPage title={loc.settings.nav.data} icon={<Save />}>
      {/* Profile backup */}
      <SettingsGroup label={loc.settings.backupTitle} description={loc.settings.backupDesc}>
        <div className="flex flex-wrap gap-3 px-4 py-3">
          <Button variant="primary" onClick={onExportBackup}>
            <Download /> {loc.settings.exportBackupBtn}
          </Button>
          <Button onClick={onImportBackup}>
            <Upload /> {loc.settings.importBackupBtn}
          </Button>
        </div>
      </SettingsGroup>

      {/* Safe JSON import and export of themes */}
      <SettingsGroup label={loc.settings.themePortability}>
        <SettingRow
          compact
          title={loc.settings.exportTheme}
          htmlFor={`${id}-export`}
          control={
            <Button variant="secondary" size="sm" onClick={onExportTheme}>
              {loc.settings.generateJson}
            </Button>
          }
        >
          <div className="flex flex-col gap-2.5">
            <TextArea
              id={`${id}-export`}
              readOnly
              mono
              size="sm"
              value={jsonExportContent}
              placeholder={loc.settings.generateJsonPlaceholder}
              rows={6}
              className="resize-none text-accent-cyan"
            />
            {jsonExportContent && (
              <Button onClick={handleCopyJson} className="self-start">
                {copiedJson ? <Check className="text-accent-green" /> : <Copy />}
                {copiedJson ? loc.settings.copiedJson : loc.settings.copyJson}
              </Button>
            )}
          </div>
        </SettingRow>
        <SettingRow compact title={loc.settings.importTheme} htmlFor={`${id}-import`}>
          <div className="flex flex-col gap-2.5">
            <TextArea
              id={`${id}-import`}
              mono
              size="sm"
              value={jsonImportContent}
              onChange={(e) => onJsonImportContentChange(e.target.value)}
              placeholder={loc.settings.importPlaceholder}
              rows={6}
              className="resize-none"
            />
            <Button variant="secondary" onClick={onImportTheme} className="self-start">
              <Upload />
              {loc.settings.verifyImport}
            </Button>
          </div>
        </SettingRow>
      </SettingsGroup>
    </SettingsPage>
  );
};
