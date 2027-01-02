import React, { useId } from 'react';
import { Check, FolderOpen, Search, X } from '../../../components/ui/icons';
import type { LibraryViewProps } from '../LibraryView';
import { fmt } from '../../../utils/fmt';
import { Button, Card, FieldLabel, IconButton, TextField } from '../../../components/ui';

type LibraryScanPanelProps = Pick<LibraryViewProps, 'loc' | 'setIsScanFolderOpen' | 'scanFolder' | 'setScanFolder' | 'handlePickFolder' | 'handleScanLibrary' | 'isScanning' | 'scanResult'>;

/** Scan a folder typed by hand (or picked) into the library. */
export const LibraryScanPanel: React.FC<LibraryScanPanelProps> = ({
  handlePickFolder,
  handleScanLibrary,
  isScanning,
  loc,
  scanFolder,
  scanResult,
  setIsScanFolderOpen,
  setScanFolder,
}) => {
  const fieldId = useId();
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between">
        <FieldLabel htmlFor={fieldId} className="mb-0">{loc.library.scanPathLabel}</FieldLabel>
        <IconButton size="sm" label={loc.common.close} onClick={() => setIsScanFolderOpen(false)}>
          <X />
        </IconButton>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <TextField
          id={fieldId}
          mono
          value={scanFolder}
          onChange={(e) => setScanFolder(e.target.value)}
          placeholder={loc.library.scanPathPlaceholder}
          className="min-w-52 flex-1"
        />
        <Button onClick={handlePickFolder} title={loc.library.browseDolphinTooltip}>
          <FolderOpen /> {loc.library.browseDolphin}
        </Button>
        <Button onClick={handleScanLibrary} busy={isScanning}>
          <Search /> {loc.library.runScan}
        </Button>
      </div>
      {scanResult && (
        <div className="mt-2.5 text-ui">
          <p>
            <Check size={16} className="icon-inline mr-1 text-accent-green" />
            {fmt(loc.library.scanSummary, String(scanResult.total_files_found), String(scanResult.new_or_updated_tracks), String(scanResult.skipped_unchanged))}
          </p>
          {scanResult.relinked > 0 && <p>{fmt(loc.library.refreshSummary.relinked, String(scanResult.relinked))}</p>}
          {scanResult.removed > 0 && <p>{fmt(loc.library.refreshSummary.missing_removed, String(scanResult.removed))}</p>}
        </div>
      )}
    </Card>
  );
};
