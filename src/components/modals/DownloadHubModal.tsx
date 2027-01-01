import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, Folder, Play } from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import { useVisibleInterval } from '../../hooks/useVisibleInterval';
import { type Language, type Translations, getTranslations } from '../../i18n';
import type { DownloadJob } from '../../types/downloads';
import { basenameOf, joinPath } from '../../utils/exportPaths';
import { formatBytes } from '../../utils/fileSizeFormat';
import { fmt } from '../../utils/fmt';
import { JobState } from '../../views/downloads/sections/JobState';
import {
  Button,
  Callout,
  Card,
  EmptyState,
  FieldLabel,
  LoadingBlock,
  ModalBody,
  ModalHeader,
  ModalShell,
  ProgressBar,
  SectionHeader,
  TextField,
} from '../ui';

interface DownloadHubModalProps {
  onClose: () => void;
  onRefreshLibrary: () => void;
  onPlayPath: (path: string) => void;
  currentLang: Language;
}

const AUDIO_FILE_NAME = /\.(mp3|flac|ogg|wav|m4a|opus)$/;

/** The audio file that an address points at, or `null` when it names none that can be read. */
function audioFileNameIn(url: string): string | null {
  try {
    const name = new URL(url).pathname.split('/').pop() ?? '';
    return AUDIO_FILE_NAME.test(name) ? decodeURIComponent(name) : null;
  } catch {
    return null;
  }
}

interface JobCardProps {
  job: DownloadJob;
  loc: Translations;
  cancelling: boolean;
  onCancel: () => void;
  onPlay: () => void;
}

/** One download: its state, how far it is, and what can be done with it. */
function JobCard({ job, loc, cancelling, onCancel, onPlay }: JobCardProps) {
  const percent = job.total_bytes ? Math.min(100, Math.round((job.downloaded_bytes / job.total_bytes) * 100)) : null;
  const fileName = basenameOf(job.destination_path);

  return (
    <Card padding="row" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <JobState loc={loc} state={job.state} />
          <span className="truncate text-sm font-semibold text-fg" title={job.destination_path}>
            {fileName}
          </span>
        </div>
        {job.state === 'Downloading' && (
          <Button size="sm" busy={cancelling} onClick={onCancel}>
            {loc.common.cancel}
          </Button>
        )}
        {job.state === 'Completed' && (
          <Button size="sm" onClick={onPlay}>
            <Play /> {loc.downloadHub.playInAuralune}
          </Button>
        )}
      </div>

      {job.state === 'Downloading' && (
        <div>
          <ProgressBar value={percent} label={fileName} />
          <div className="mt-1 flex justify-between text-xs text-fg-muted tabular-nums">
            <span>
              {formatBytes(job.downloaded_bytes)}
              {job.total_bytes ? ` / ${formatBytes(job.total_bytes)}` : ''}
            </span>
            <span>{percent !== null ? `${percent}%` : loc.downloadHub.streaming}</span>
          </div>
        </div>
      )}

      {job.error && (
        <p className="text-xs text-accent-red">
          {loc.downloadHub.error} {job.error}
        </p>
      )}

      {job.state === 'Completed' && job.actual_sha256 && (
        <p className="font-mono text-xxs text-fg-muted">
          SHA-256: {job.actual_sha256.substring(0, 16)}...
          {job.expected_sha256 && loc.downloadHub.verified}
        </p>
      )}
    </Card>
  );
}

export function DownloadHubModal({ onClose, onRefreshLibrary, onPlayPath, currentLang }: DownloadHubModalProps) {
  const loc = getTranslations(currentLang);
  const titleId = useId();
  const [remoteUrl, setRemoteUrl] = useState('');
  const [destinationFolder, setDestinationFolder] = useState('');
  const [filename, setFilename] = useState('');
  const [expectedSha, setExpectedSha] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  /** The form field that stopped the last submit, and why. */
  const [refused, setRefused] = useState<{ field: 'url' | 'folder'; why: string } | null>(null);
  /** Null until they are loaded. */
  const [jobs, setJobs] = useState<DownloadJob[] | null>(null);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const jobsSeqRef = useRef(0);
  const showError = (text: string) => setNotice({ kind: 'error', text });

  const fetchJobs = async () => {
    const seq = ++jobsSeqRef.current;
    try {
      const list = await invoke<DownloadJob[]>('list_download_jobs');
      if (jobsSeqRef.current !== seq) return;
      setJobs(list);
      setJobsError(null);
    } catch (err: unknown) {
      if (jobsSeqRef.current === seq) setJobsError(errorMessage(err));
    }
  };

  useEffect(() => {
    void fetchJobs();
    invoke<string>('get_default_music_dir')
      .then((dir) => setDestinationFolder((prev) => prev || dir))
      .catch((err: unknown) => console.warn('Failed to fetch default music dir:', errorMessage(err)));
  }, []);
  useVisibleInterval(() => void fetchJobs(), 1000);

  const handleUrlChange = (url: string) => {
    setRemoteUrl(url);
    setRefused(null);
    if (URL.canParse(url)) setFilename((prev) => audioFileNameIn(url) ?? (prev || 'audio_download.mp3'));
  };

  const handlePickFolder = async () => {
    try {
      const selected = await invoke<string | null>('pick_folder');
      if (!selected) return;
      setDestinationFolder(selected);
      setRefused(null);
    } catch (err: unknown) {
      showError(fmt(loc.downloadHub.errorSelectFolder, errorMessage(err)));
    }
  };

  const handleStartDownload = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setNotice(null);

    const trimmedUrl = remoteUrl.trim();
    if (!URL.canParse(trimmedUrl)) {
      setRefused({ field: 'url', why: loc.downloadHub.errorInvalidUrl });
      return;
    }
    if (!destinationFolder.trim()) {
      setRefused({ field: 'folder', why: loc.downloadHub.errorSpecifyDest });
      return;
    }

    setIsSubmitting(true);
    try {
      await invoke('add_download_job', {
        remoteUrl: trimmedUrl,
        destinationPath: joinPath(destinationFolder, filename.trim() || 'audio_track.mp3'),
        expectedSha256: expectedSha.trim() || null,
      });

      setNotice({ kind: 'success', text: loc.downloadHub.jobAdded });
      setRemoteUrl('');
      setFilename('');
      setExpectedSha('');
      await fetchJobs();
    } catch (err: unknown) {
      showError(fmt(loc.downloadHub.errorStartDownload, errorMessage(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    setCancellingId(jobId);
    try {
      await invoke('cancel_download_job', { jobId });
      await fetchJobs();
    } catch (err: unknown) {
      showError(fmt(loc.downloadHub.errorCancel, errorMessage(err)));
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <ModalShell onClose={onClose} layer="studio" size="xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.downloadHub.title}
        subtitle={loc.downloadHub.subtitle}
        icon={<Download size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody>
        <p className="text-xs text-fg-muted">{loc.downloadHub.securityBanner}</p>

        {notice?.kind === 'error' && (
          <Callout tone="danger" icon={<AlertCircle />}>
            {notice.text}
          </Callout>
        )}
        {notice?.kind === 'success' && (
          <Callout tone="green" role="status" icon={<CheckCircle2 />}>
            {notice.text}
          </Callout>
        )}

        {/* New download */}
        <form onSubmit={handleStartDownload} noValidate className="flex flex-col gap-3.5">
          <div>
            <FieldLabel htmlFor={`${titleId}-url`}>{loc.downloadHub.directUrl}</FieldLabel>
            <TextField
              id={`${titleId}-url`}
              type="url"
              required
              placeholder="https://archive.org/download/.../track.flac"
              value={remoteUrl}
              error={refused?.field === 'url' ? refused.why : null}
              onChange={(e) => handleUrlChange(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.2fr_0.8fr]">
            <div>
              <FieldLabel htmlFor={`${titleId}-dest`}>{loc.downloadHub.destinationFolder}</FieldLabel>
              <div className="flex gap-2">
                <div className="min-w-0 flex-1">
                  <TextField
                    id={`${titleId}-dest`}
                    required
                    readOnly
                    placeholder={loc.downloadHub.selectFolderPlaceholder}
                    value={destinationFolder}
                    error={refused?.field === 'folder' ? refused.why : null}
                    className="text-fg-secondary"
                  />
                </div>
                <Button onClick={handlePickFolder} className="self-start">
                  <Folder /> {loc.downloadHub.browse}
                </Button>
              </div>
            </div>

            <div>
              <FieldLabel htmlFor={`${titleId}-name`}>{loc.downloadHub.filename}</FieldLabel>
              <TextField
                id={`${titleId}-name`}
                required
                placeholder={loc.downloadHub.filenamePlaceholder}
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
              />
            </div>
          </div>

          <div>
            <FieldLabel htmlFor={`${titleId}-sha`}>
              {loc.downloadHub.expectedSha256}{' '}
              <span className="font-normal normal-case text-fg-muted">{loc.downloadHub.integrityOptional}</span>
            </FieldLabel>
            <TextField
              id={`${titleId}-sha`}
              mono
              placeholder={loc.downloadHub.shaPlaceholder}
              value={expectedSha}
              onChange={(e) => setExpectedSha(e.target.value)}
              className="text-xs"
            />
          </div>

          <Button type="submit" variant="primary" busy={isSubmitting} className="self-end">
            <Download />
            {loc.downloadHub.startDownload}
          </Button>
        </form>

        <SectionHeader title={loc.downloadHub.queueTitle} count={jobs?.length || undefined} />
        {jobsError && (
          <Callout tone="danger" icon={<AlertCircle />}>
            {fmt(loc.downloadHub.errorLoadJobs, jobsError)}
          </Callout>
        )}
        {!jobs && !jobsError && <LoadingBlock label={loc.common.loading} />}
        {jobs?.length === 0 && <EmptyState icon={<Download />} title={loc.downloadHub.emptyQueue} />}
        {jobs?.map((job) => (
          <JobCard
            key={job.id}
            job={job}
            loc={loc}
            cancelling={cancellingId === job.id}
            onCancel={() => void handleCancelJob(job.id)}
            onPlay={() => {
              onRefreshLibrary();
              onPlayPath(job.destination_path);
            }}
          />
        ))}
      </ModalBody>
    </ModalShell>
  );
}
