import { useState } from 'react';
import { Button, Callout, SettingRow, SettingsGroup } from '../../../components/ui';
import { AlertTriangle, Wrench } from '../../../components/ui/icons';
import type { RepairTools } from '../../../hooks/useRepairTools';
import type { Translations } from '../../../i18n';
import type { AnalysisKind, CacheKind, DatabaseReport } from '../../../types/maintenance';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import { RedoAnalysisDialog } from './RedoAnalysisDialog';
import { reveal } from './reveal';

const CACHES: readonly CacheKind[] = ['thumbnails', 'streams'];

export interface RepairGroupProps {
  loc: Translations;
  busy: boolean;
  tools: RepairTools;
}

function DatabaseProblems({ loc, report, wasRepaired, busy, onRepair }: {
  loc: Translations;
  report: DatabaseReport;
  wasRepaired: boolean;
  busy: boolean;
  onRepair: () => void;
}) {
  const { repair: t } = loc;
  return (
    <div className="px-4 py-3">
      <Callout ref={reveal} tone={wasRepaired ? 'danger' : 'amber'} role="alert" icon={<AlertTriangle size={16} />}>
        <p className="font-semibold">{wasRepaired ? t.stillDamaged : t.problems}</p>
        <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-4 text-fg-secondary">
          {report.damage.length > 0 && <li>{t.damaged}</li>}
          {report.loose_rows > 0 && <li>{fmt(t.looseRows, report.loose_rows)}</li>}
          {!report.search_ok && <li>{t.searchBroken}</li>}
        </ul>
        {!wasRepaired && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button disabled={busy} onClick={onRepair}>
              <Wrench /> {t.repairButton}
            </Button>
            <span className="text-xs text-fg-muted">{t.repairNote}</span>
          </div>
        )}
      </Callout>
    </div>
  );
}

/** Tools for when something is wrong. None of them removes anything the listener made. */
export function RepairGroup({ loc, busy, tools }: RepairGroupProps) {
  const [isRedoOpen, setIsRedoOpen] = useState(false);
  const { repair: t } = loc;

  const redo = async (kinds: AnalysisKind[]) => {
    if (await tools.redoAnalysis(kinds)) setIsRedoOpen(false);
  };

  return (
    <>
      <SettingsGroup label={t.title}>
        <SettingRow
          compact
          title={t.databaseTitle}
          description={t.databaseDesc}
          control={
            <Button aria-label={t.checkLabel} disabled={busy} onClick={() => void tools.checkDatabase()}>
              {t.checkButton}
            </Button>
          }
        />
        {tools.problems && (
          <DatabaseProblems
            loc={loc}
            report={tools.problems}
            wasRepaired={tools.wasRepaired}
            busy={busy}
            onRepair={() => void tools.repairDatabase()}
          />
        )}
        {CACHES.map((kind) => {
          const { title, desc } = t.caches[kind];
          const size = tools.cacheSizes[kind];
          return (
            <SettingRow
              key={kind}
              compact
              title={title}
              description={size === undefined ? desc : `${formatBytes(size)} · ${desc}`}
              control={
                <Button
                  aria-label={fmt(t.clearLabel, title)}
                  disabled={busy || !size}
                  onClick={() => void tools.clearCache(kind)}
                >
                  {t.clearButton}
                </Button>
              }
            />
          );
        })}
        <SettingRow
          compact
          title={t.analysisTitle}
          description={t.analysisDesc}
          control={
            <Button aria-label={t.redoTitle} disabled={busy} onClick={() => setIsRedoOpen(true)}>
              {t.redoButton}
            </Button>
          }
        />
      </SettingsGroup>
      {isRedoOpen && (
        <RedoAnalysisDialog
          loc={loc}
          busy={busy}
          onClose={() => setIsRedoOpen(false)}
          onConfirm={(kinds) => void redo(kinds)}
        />
      )}
    </>
  );
}
