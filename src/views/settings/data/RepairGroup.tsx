import type React from 'react';
import { useState } from 'react';
import { Button, Callout, SettingRow, SettingsGroup } from '../../../components/ui';
import { AlertTriangle, Wrench } from '../../../components/ui/icons';
import { useRunningAction } from '../../../hooks/useRunningAction';
import type { RepairTools } from '../../../hooks/useRepairTools';
import type { Translations } from '../../../i18n';
import type { AnalysisKind, DatabaseReport } from '../../../types/maintenance';
import { fmt } from '../../../utils/fmt';
import { RedoAnalysisStep } from './RedoAnalysisStep';
import { reveal } from './reveal';

export interface RepairGroupProps {
  loc: Translations;
  /** An action of the page is running. */
  busy: boolean;
  /** The library is being scanned, so none of the tools can start. */
  isLibraryBusy: boolean;
  tools: RepairTools;
}

function DatabaseProblems({ loc, report, wasRepaired, repairButton }: {
  loc: Translations;
  report: DatabaseReport;
  wasRepaired: boolean;
  repairButton: React.ReactNode;
}) {
  const { repair: t } = loc;
  return (
    <div className="px-4 py-3">
      <Callout
        ref={reveal}
        tone={wasRepaired ? 'danger' : 'amber'}
        role="alert"
        icon={<AlertTriangle />}
        title={wasRepaired ? t.stillDamaged : t.problems}
      >
        <ul className="flex list-disc flex-col gap-0.5 pl-4 text-fg-secondary">
          {report.damage.length > 0 && <li>{t.damaged}</li>}
          {report.loose_rows > 0 && <li>{fmt(t.looseRows, report.loose_rows)}</li>}
          {!report.search_ok && <li>{t.searchBroken}</li>}
        </ul>
        {!wasRepaired && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {repairButton}
            <span className="text-xs text-fg-muted">{t.repairNote}</span>
          </div>
        )}
      </Callout>
    </div>
  );
}

/** Tools for when something is wrong. None of them removes anything the listener made. */
export function RepairGroup({ loc, busy, isLibraryBusy, tools }: RepairGroupProps) {
  const [isRedoOpen, setIsRedoOpen] = useState(false);
  const { run, buttonState } = useRunningAction<'check' | 'repair'>(busy || isLibraryBusy);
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
            <Button
              size="sm"
              aria-label={t.checkLabel}
              onClick={() => void run('check', tools.checkDatabase)}
              {...buttonState('check')}
            >
              {t.checkButton}
            </Button>
          }
        />
        {tools.problems && (
          <DatabaseProblems
            loc={loc}
            report={tools.problems}
            wasRepaired={tools.wasRepaired}
            repairButton={
              <Button size="sm" onClick={() => void run('repair', tools.repairDatabase)} {...buttonState('repair')}>
                <Wrench /> {t.repairButton}
              </Button>
            }
          />
        )}
        <SettingRow
          compact
          title={t.analysisTitle}
          description={t.analysisDesc}
          control={
            <Button size="sm" aria-label={t.redoTitle} disabled={busy || isLibraryBusy} onClick={() => setIsRedoOpen(true)}>
              {t.redoButton}
            </Button>
          }
        />
      </SettingsGroup>
      {isRedoOpen && (
        <RedoAnalysisStep
          loc={loc}
          busy={busy}
          isLibraryBusy={isLibraryBusy}
          onBack={() => setIsRedoOpen(false)}
          onConfirm={(kinds) => void redo(kinds)}
        />
      )}
    </>
  );
}
