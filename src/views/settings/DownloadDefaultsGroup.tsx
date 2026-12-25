import React, { useState } from 'react';
import { Button, Callout, Select, SegmentedControl, SettingRow, SettingsGroup } from '../../components/ui';
import { FolderOpen } from '../../components/ui/icons';
import { MAX_CONCURRENCY_CHOICES, type DownloadsManager } from '../../hooks/useDownloadsManager';
import type { Translations } from '../../i18n';
import {
  BITRATES,
  defaultBitrateFor,
  downloadFormats,
  folderLayouts,
  formatQualityNote,
} from '../downloads/downloadFormatModel';
import { ToggleRow } from './ToggleRow';

export type DownloadDefaults = Pick<
  DownloadsManager,
  | 'defaultDir'
  | 'defaultFormat'
  | 'setDefaultFormat'
  | 'defaultBitrate'
  | 'setDefaultBitrate'
  | 'defaultFolderStructure'
  | 'setDefaultFolderStructure'
  | 'autoQueue'
  | 'setAutoQueue'
  | 'autoPlayFirst'
  | 'setAutoPlayFirst'
  | 'maxConcurrency'
  | 'setMaxConcurrency'
  | 'pickFolder'
  | 'enqueueError'
  | 'setEnqueueError'
>;

/** What a new download starts with: the choices of the download form, and how many run together. */
export const DownloadDefaultsGroup: React.FC<{ loc: Translations; downloads: DownloadDefaults }> = ({ loc, downloads }) => {
  const text = loc.settings.libraryDownloads;
  const bitrates = BITRATES[downloads.defaultFormat];
  // The download form reports its errors in the same place; only one from the folder picker belongs here.
  const [hasPicked, setHasPicked] = useState(false);

  return (
    <SettingsGroup label={loc.nav.downloads}>
      <SettingRow
        compact
        title={loc.urlImport.destFolder}
        description={<span className="font-mono break-all">{downloads.defaultDir}</span>}
        control={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setHasPicked(true);
              downloads.setEnqueueError(null);
              void downloads.pickFolder();
            }}
          >
            <FolderOpen />
            {loc.urlImport.browse}
          </Button>
        }
      >
        {hasPicked && downloads.enqueueError && (
          <Callout tone="danger" role="alert">
            {downloads.enqueueError}
          </Callout>
        )}
      </SettingRow>
      <SettingRow
        compact
        title={loc.urlImport.targetFormat}
        description={formatQualityNote(loc, downloads.defaultFormat)}
        control={
          <Select
            aria-label={loc.urlImport.targetFormat}
            value={downloads.defaultFormat}
            options={downloadFormats(loc).map((format) => ({ value: format.id, label: format.name }))}
            onChange={(format) => {
              downloads.setDefaultFormat(format);
              downloads.setDefaultBitrate(defaultBitrateFor(format));
            }}
            align="end"
            className="w-48"
          />
        }
      />
      {bitrates && (
        <SettingRow
          compact
          title={loc.urlImport.encodingQuality}
          control={
            <Select
              aria-label={loc.urlImport.encodingQuality}
              value={downloads.defaultBitrate}
              options={bitrates.map((choice) => ({ value: choice.id, label: choice.label }))}
              onChange={downloads.setDefaultBitrate}
              align="end"
              className="w-52"
            />
          }
        />
      )}
      <SettingRow
        compact
        title={text.folderLayout}
        control={
          <Select
            aria-label={text.folderLayout}
            value={downloads.defaultFolderStructure}
            options={folderLayouts(loc)}
            onChange={downloads.setDefaultFolderStructure}
            align="end"
            className="w-64"
          />
        }
      />
      <ToggleRow title={loc.downloads.autoQueueToggle} checked={downloads.autoQueue} onChange={downloads.setAutoQueue} />
      <ToggleRow
        title={loc.downloads.autoPlayFirstToggle}
        checked={downloads.autoPlayFirst}
        onChange={downloads.setAutoPlayFirst}
      />
      <SettingRow
        compact
        title={text.atOnce}
        description={text.atOnceDesc}
        control={
          <SegmentedControl
            size="sm"
            label={text.atOnce}
            items={MAX_CONCURRENCY_CHOICES.map((count) => ({ value: String(count), label: String(count) }))}
            value={String(downloads.maxConcurrency)}
            onChange={(value) =>
              downloads.setMaxConcurrency(MAX_CONCURRENCY_CHOICES.find((count) => String(count) === value) ?? 1)
            }
          />
        }
      />
    </SettingsGroup>
  );
};
