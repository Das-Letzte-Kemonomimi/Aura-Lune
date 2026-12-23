import { useMemo } from 'react';
import { getTranslations, type Language } from '../../../i18n';
import { useAudioFileReport } from '../../../hooks/useAudioFileReport';
import type { AudioFileReport } from '../../../types/audioReport';
import { basenameOf, dirnameOf, stripFileScheme } from '../../../utils/exportPaths';
import { isProviderUri } from '../../../utils/providerUri';
import { isStreamUri } from '../../../utils/radioStation';
import { Badge, Button, Callout, EmptyState, Spinner } from '../../ui';
import { AlertTriangle, BarChart2, Radio, RefreshCw } from '../../ui/icons';
import { buildReportGroups, channelName, formatLevel } from './audioReportModel';
import { ReportSpectrogram } from './ReportSpectrogram';
import { InfoTip, ReportGroupCard } from './ReportValue';

export interface AudioReportViewProps {
  trackPath?: string;
  trackTitle: string;
  currentLang?: Language;
}

type Texts = ReturnType<typeof getTranslations>['audioReport'];

/** What the file of the playing track measures. */
export function AudioReportView({ trackPath, trackTitle, currentLang = 'en' }: AudioReportViewProps) {
  const t = getTranslations(currentLang).audioReport;
  const isRadio = isStreamUri(trackPath);
  const { report, error, loading, measureAgain } = useAudioFileReport(isRadio ? null : trackPath || null);

  if (isRadio) return <EmptyState icon={<Radio size={22} />} title={t.radioTitle} description={t.radioHint} />;
  if (!trackPath) return <EmptyState icon={<BarChart2 size={22} />} title={t.emptyTitle} description={t.emptyHint} />;

  // The path of a streamed track leads into the app's cache, which means nothing to the listener.
  const isStreamed = isProviderUri(trackPath);
  const localPath = isStreamed ? null : stripFileScheme(trackPath);

  return (
    <div className="@container flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <div className="truncate text-md font-bold text-fg">{localPath ? basenameOf(localPath) : trackTitle}</div>
          <div className="mt-0.5 truncate text-xs text-fg-muted" title={localPath ?? undefined}>
            {localPath ? dirnameOf(localPath) : t.streamedHint}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {report && <FormatBadge file={report.file} t={t} />}
          <Button size="sm" onClick={measureAgain} disabled={loading}>
            <RefreshCw />
            {t.again}
          </Button>
        </div>
      </div>

      {loading && (
        <div className="flex flex-col items-center gap-3 py-20 text-ui text-fg-secondary" role="status">
          <Spinner size="lg" />
          {t.measuring}
        </div>
      )}
      {error && (
        <Callout tone="danger" icon={<AlertTriangle size={16} />}>
          <div className="font-semibold">{t.failed}</div>
          <div className="mt-1 text-xs break-words text-fg-secondary">{error}</div>
        </Callout>
      )}
      {report && <Report report={report} t={t} />}
    </div>
  );
}

function FormatBadge({ file, t }: { file: AudioFileReport['file']; t: Texts }) {
  const kind = file.lossless === null ? '' : `, ${file.lossless ? t.lossless : t.lossy}`;
  return (
    <Badge tone="cyan" size="md">
      {file.codec}
      {kind}
    </Badge>
  );
}

function Report({ report, t }: { report: AudioFileReport; t: Texts }) {
  const groups = useMemo(() => buildReportGroups(report, t), [report, t]);
  return (
    <>
      <ReportSpectrogram data={report.spectrogram} truePeak={report.measurements.true_peak} t={t} />
      <div className="grid items-start gap-4 @2xl:grid-cols-2 @6xl:grid-cols-4">
        <div className="flex flex-col gap-4">
          <ReportGroupCard group={groups.fileGroup} t={t} />
        </div>
        <div className="flex flex-col gap-4">
          <ReportGroupCard group={groups.levelGroup} t={t}>
            <ChannelTable report={report} t={t} />
          </ReportGroupCard>
        </div>
        <div className="flex flex-col gap-4">
          <ReportGroupCard group={groups.loudnessGroup} t={t} />
          <ReportGroupCard group={groups.gainGroup} t={t} />
        </div>
        <div className="flex flex-col gap-4">
          {groups.stereoGroup && <ReportGroupCard group={groups.stereoGroup} t={t} />}
          <ReportGroupCard group={groups.toneGroup} t={t} />
          <ReportGroupCard group={groups.silenceGroup} t={t} />
        </div>
      </div>
    </>
  );
}

/** Levels of every channel; a mono file has nothing to compare. */
function ChannelTable({ report, t }: { report: AudioFileReport; t: Texts }) {
  const channels = report.measurements.per_channel;
  if (channels.length < 2) return null;
  const heads = [t.channel, t.peak, t.rms, t.crest, 'DR'];
  return (
    <div className="mt-3 border-t border-line pt-3">
      <h4 className="flex items-center gap-1 text-ui text-fg-secondary">
        {t.groupChannels}
        <InfoTip label={t.groupChannels} text={t.info.perChannel} t={t} />
      </h4>
      <table className="mt-1 w-full text-right font-mono text-xs text-fg tabular-nums">
        <thead>
          <tr>
            {heads.map((head) => (
              <th key={head} scope="col" className="py-1 text-xxs font-normal text-fg-muted first:text-left">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {channels.map((channel, index) => (
            <tr key={index}>
              <th scope="row" className="py-0.5 text-left font-normal text-fg-secondary">
                {channelName(index, channels.length, t)}
              </th>
              <td>{formatLevel(channel.peak_db, '')}</td>
              <td>{formatLevel(channel.rms_db, '')}</td>
              <td>{formatLevel(channel.crest_db, '')}</td>
              <td>{formatLevel(channel.dynamic_range, '', { digits: 1 })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
