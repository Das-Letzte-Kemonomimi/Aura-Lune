import React, { lazy, Suspense, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  RefreshCw,
  RotateCw,
} from '../../components/ui/icons';
import { Button, Callout, Card, ScrollList, SectionHeader, SettingsGroup } from '../../components/ui';
import { errorMessage, openExternalUrl } from '../../api/ipc';
import type { UpdateManager } from '../../hooks/useUpdateManager';
import type { Language, Translations } from '../../i18n';
import type { InstallKind, UpdateInfo } from '../../types/updates';
import { fmt } from '../../utils/fmt';
import { MarkdownText } from '../../components/common/MarkdownText';
import { cn } from '../../utils/cn';
import { DownloadProgress } from './DownloadProgress';
import { PreviousVersionGroup } from './PreviousVersionGroup';
import { SettingsPage } from './SettingsPage';
import { ToggleRow } from './ToggleRow';

/** Loaded with this page only: the release notes of every version come with it. */
const ChangelogView = lazy(() => import('../changelog/ChangelogView').then((m) => ({ default: m.ChangelogView })));

interface InstallKindInfo {
  label: keyof Translations['updates'];
  /** How to update when the app cannot do it itself. */
  notice?: keyof Translations['updates'];
  /** The installations that update themselves can also go back a version. */
  canGoBack?: boolean;
}

const INSTALL_KINDS: Record<InstallKind, InstallKindInfo> = {
  app_image_managed: { label: 'kindManaged', canGoBack: true },
  app_image_other: { label: 'kindOther', notice: 'noticeOther' },
  windows_nsis: { label: 'kindWindowsNsis', canGoBack: true },
  windows_portable: { label: 'kindWindowsPortable', notice: 'noticeWindowsPortable', canGoBack: true },
  windows_portable_read_only: { label: 'kindWindowsPortableReadOnly', notice: 'noticeWindowsPortable' },
  system: { label: 'kindSystem', notice: 'noticeSystem' },
  dev_server: { label: 'kindDevServer', notice: 'noticeDevServer' },
  flatpak: { label: 'kindFlatpak', notice: 'noticeFlatpak' },
};

interface VersionCardProps {
  loc: Translations;
  version: string | null | undefined;
  /** What the listener can do with it. */
  state: string;
  notes?: string | null;
  onOpenLink: (url: string) => Promise<void>;
  children: React.ReactNode;
}

/** The version that is offered or waits for a restart, with its release notes to unfold. */
function VersionCard({ loc, version, state, notes, onOpenLink, children }: VersionCardProps) {
  const [notesExpanded, setNotesExpanded] = useState(false);
  return (
    <Card highlight="green" className="flex flex-col gap-3">
      <SectionHeader
        icon={<Download />}
        tone="green"
        title={`Auralune ${version ?? ''}`}
        description={state}
        actions={
          notes && (
            <Button size="sm" aria-expanded={notesExpanded} onClick={() => setNotesExpanded((open) => !open)}>
              {loc.updates.releaseNotes}
              <ChevronDown className={cn('motion-safe:transition-transform', notesExpanded && 'rotate-180')} />
            </Button>
          )
        }
      />
      {notes && notesExpanded && (
        <ScrollList className="max-h-65">
          <MarkdownText source={notes} onOpenLink={onOpenLink} />
        </ScrollList>
      )}
      {children}
    </Card>
  );
}

interface CardProps {
  loc: Translations;
  updates: UpdateManager;
  onOpenLink: (url: string) => Promise<void>;
}

function OpenReleaseButton({ loc, updates, onOpenLink }: CardProps) {
  const url = updates.info?.release_url;
  if (!url) return null;
  return (
    <Button onClick={() => void onOpenLink(url)}>
      <ExternalLink /> {loc.updates.openRelease}
    </Button>
  );
}

/** A newer version, or the older one the user went back to, that waits for a restart. */
function InstalledCard(props: CardProps) {
  const { loc, updates, onOpenLink } = props;
  const { info, previousVersion } = updates;
  const t = loc.updates;
  return (
    <VersionCard
      loc={loc}
      version={previousVersion ?? info?.latest_version}
      state={previousVersion ? fmt(t.previousReady, previousVersion) : t.installedReady}
      notes={previousVersion ? null : info?.release_notes}
      onOpenLink={onOpenLink}
    >
      <div className="flex flex-wrap gap-2.5">
        <Button variant="primary" onClick={() => void updates.restart()}>
          <RotateCw /> {t.restartNow}
        </Button>
        {!previousVersion && <OpenReleaseButton {...props} />}
      </div>
    </VersionCard>
  );
}

/** The newer version on offer: how to get it, or the progress of its download. */
function AvailableCard({ info, notice, ...props }: CardProps & { info: UpdateInfo; notice: string | undefined }) {
  const { loc, updates, onOpenLink } = props;
  const { installing, isSkipped } = updates;
  const t = loc.updates;
  const isUpdating = installing && updates.previousVersion === null;
  return (
    <VersionCard
      loc={loc}
      version={info.latest_version}
      state={t.available}
      notes={info.release_notes}
      onOpenLink={onOpenLink}
    >
      {isUpdating && (
        <DownloadProgress progress={updates.progress} describe={(percent) => fmt(t.downloading, percent)} />
      )}
      {!info.can_install && notice && <div className="text-ui leading-normal text-fg-secondary">{notice}</div>}
      <div className="flex flex-wrap gap-2.5">
        {info.can_install && (
          <Button
            variant="primary"
            busy={isUpdating}
            disabled={installing && !isUpdating}
            onClick={() => void updates.install()}
          >
            <Download /> {t.install}
          </Button>
        )}
        <OpenReleaseButton {...props} />
        {!isSkipped && (
          <Button variant="ghost" onClick={() => void updates.skip()} disabled={installing}>
            {t.skip}
          </Button>
        )}
      </div>
      {isSkipped && <div className="text-xs text-fg-muted">{t.skipped}</div>}
    </VersionCard>
  );
}

/** What the last check found, unless an installed version already waits for a restart. */
function VersionStatus({ notice, ...card }: CardProps & { notice: string | undefined }) {
  const { info, installed } = card.updates;
  if (installed) return <InstalledCard {...card} />;
  if (!info) return null;
  if (info.available) return <AvailableCard {...card} info={info} notice={notice} />;
  return (
    <Callout tone="green" icon={<CheckCircle2 />}>
      {card.loc.updates.upToDate}
    </Callout>
  );
}

/** Which build this is, and whether it looks for updates itself. */
function BuildInfoGroup({
  language,
  loc,
  updates,
  installKind,
}: UpdatesSettingsViewProps & { installKind: InstallKind }) {
  const { buildInfo, info } = updates;
  const t = loc.updates;
  const lastChecked = info?.checked_at ? new Date(info.checked_at * 1000).toLocaleString(language) : t.never;
  const facts = [
    { label: t.currentVersion, value: `v${buildInfo?.version ?? '…'}`, mono: false },
    { label: t.channel, value: buildInfo?.channel === 'dev' ? t.channelDev : t.channelStable, mono: false },
    { label: t.commit, value: buildInfo?.commit_short ?? '…', mono: true },
    { label: t.installKind, value: t[INSTALL_KINDS[installKind].label], mono: false },
  ];
  return (
    <SettingsGroup label={loc.settings.group.buildInfo}>
      <dl className="grid grid-cols-2 gap-px bg-line">
        {facts.map((fact) => (
          <div key={fact.label} className="bg-black/30 px-4 py-3">
            <dt className="label-caps text-fg-muted">{fact.label}</dt>
            <dd className={cn('mt-0.5 text-ui font-semibold text-fg', fact.mono && 'font-mono')}>{fact.value}</dd>
          </div>
        ))}
      </dl>
      {installKind !== 'flatpak' && (
        <ToggleRow
          title={t.autoCheck}
          description={`${t.autoCheckDesc} (${t.lastChecked}: ${lastChecked})`}
          checked={updates.autoCheckEnabled}
          onChange={(enabled) => void updates.setAutoCheck(enabled)}
        />
      )}
    </SettingsGroup>
  );
}

export interface UpdatesSettingsViewProps {
  language: Language;
  loc: Translations;
  updates: UpdateManager;
}

export const UpdatesSettingsView: React.FC<UpdatesSettingsViewProps> = ({ language, loc, updates }) => {
  const { buildInfo, info, checking, installing, installed } = updates;
  const [linkError, setLinkError] = useState<string | null>(null);
  const t = loc.updates;
  const installKind = buildInfo?.install_kind ?? info?.install_kind ?? 'system';
  const { notice, canGoBack } = INSTALL_KINDS[installKind];
  // Flatpak delivers updates itself, so there is nothing to check or switch on here.
  const managedByFlatpak = installKind === 'flatpak';
  const error = updates.error ?? linkError;

  const openLink = async (url: string) => {
    setLinkError(null);
    try {
      await openExternalUrl(url);
    } catch (e: unknown) {
      setLinkError(errorMessage(e));
    }
  };

  return (
    <SettingsPage
      title={t.title}
      icon={<Download />}
      actions={
        !managedByFlatpak && (
          <Button busy={checking} onClick={() => void updates.checkNow()} disabled={installing}>
            <RefreshCw />
            {t.checkNow}
          </Button>
        )
      }
    >
      <BuildInfoGroup language={language} loc={loc} updates={updates} installKind={installKind} />
      {managedByFlatpak && <Callout tone="cyan">{t.noticeFlatpak}</Callout>}

      <VersionStatus loc={loc} updates={updates} onOpenLink={openLink} notice={notice && t[notice]} />
      {!installed && canGoBack && <PreviousVersionGroup loc={loc} updates={updates} />}

      {error && (
        <Callout tone="danger" icon={<AlertTriangle />} title={t.errorPrefix}>
          {error}
        </Callout>
      )}

      <Suspense fallback={null}>
        <ChangelogView currentLang={language} channel={buildInfo?.channel} />
      </Suspense>
    </SettingsPage>
  );
};
