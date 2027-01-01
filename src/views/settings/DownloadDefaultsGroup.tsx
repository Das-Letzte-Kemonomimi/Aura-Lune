import React, { useState } from 'react';
import { Button, Callout, SettingRow, SettingsGroup } from '../../components/ui';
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
import { SegmentedRow, SelectRow } from './ChoiceRow';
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
      <SelectRow
        title={loc.urlImport.targetFormat}
        description={formatQualityNote(loc, downloads.defaultFormat)}
        value={downloads.defaultFormat}
        options={downloadFormats(loc).map((format) => ({ value: format.id, label: format.name }))}
        onChange={(format) => {
          downloads.setDefaultFormat(format);
          downloads.setDefaultBitrate(defaultBitrateFor(format));
        }}
        className="w-48"
      />
      {bitrates && (
        <SelectRow
          title={loc.urlImport.encodingQuality}
          value={downloads.defaultBitrate}
          options={bitrates.map((choice) => ({ value: choice.id, label: choice.label }))}
          onChange={downloads.setDefaultBitrate}
          className="w-52"
        />
      )}
      <SelectRow
        title={text.folderLayout}
        value={downloads.defaultFolderStructure}
        options={folderLayouts(loc)}
        onChange={downloads.setDefaultFolderStructure}
        className="w-64"
      />
      <ToggleRow title={loc.downloads.autoQueueToggle} checked={downloads.autoQueue} onChange={downloads.setAutoQueue} />
      <ToggleRow
        title={loc.downloads.autoPlayFirstToggle}
        checked={downloads.autoPlayFirst}
        onChange={downloads.setAutoPlayFirst}
      />
      <SegmentedRow
        title={text.atOnce}
        description={text.atOnceDesc}
        items={MAX_CONCURRENCY_CHOICES.map((count) => ({ value: count, label: String(count) }))}
        value={downloads.maxConcurrency}
        onChange={downloads.setMaxConcurrency}
      />
    </SettingsGroup>
  );
};
