import { useDeferredValue, useId, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { type DuplicateMergeResult, useDuplicates } from '../../hooks/useDuplicates';
import { useStableCallback } from '../../hooks/useStableCallback';
import { type Language, type Translations, getTranslations } from '../../i18n';
import type { DuplicateGroup, DuplicateKind } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { intlLocale } from '../../views/stats/statsFormat';
import {
  Button,
  Callout,
  EmptyState,
  IconButton,
  LoadingBlock,
  ModalBody,
  ModalHeader,
  ModalShell,
  SegmentedControl,
} from '../ui';
import { AlertTriangle, CheckCircle2, Copy, RefreshCw, Search, X } from '../ui/icons';
import { tabIdOf } from '../ui/tabKeys';
import { CopyListButton } from './duplicates/CopyListButton';
import { DuplicateFooter } from './duplicates/DuplicateFooter';
import { type DuplicateActions, DuplicateList } from './duplicates/DuplicateList';
import { DuplicateToolbar } from './duplicates/DuplicateToolbar';
import {
  DEFAULT_CHOICES,
  DUPLICATE_KINDS,
  type DuplicateChoices,
  carryOver,
  isTicked,
  pickFile,
  preferFolder,
  searchSongs,
  selectionOf,
  songsByKind,
  tickKind,
  tickSongs,
} from './duplicates/duplicatesModel';

interface DuplicateFinderModalProps {
  onClose: () => void;
  onPlayTrack: (path: string) => void;
  currentLang: Language;
}

/** Songs that are in the library more than once, and merging them: one of them or thousands. */
export function DuplicateFinderModal({ onClose, onPlayTrack, currentLang }: DuplicateFinderModalProps) {
  const loc = getTranslations(currentLang);
  const t = loc.duplicateFinder;
  const titleId = useId();
  const duplicates = useDuplicates();
  const { groups, isSearching, searchError, result } = duplicates;
  const [actionError, setActionError] = useState<string | null>(null);
  const showError = useStableCallback((e: unknown) => setActionError(errorMessage(e)));
  const mergeError = duplicates.mergeError && fmt(t.mergeError, duplicates.mergeError);
  const error = mergeError ?? actionError;

  return (
    <ModalShell onClose={onClose} layer="studio" size="3xl" className="h-[88vh]" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.title}
        subtitle={t.subtitle}
        icon={<Copy />}
        onClose={onClose}
        closeLabel={loc.common.close}
        actions={
          <Button
            size="sm"
            busy={isSearching}
            disabled={duplicates.progress !== null}
            onClick={() => void duplicates.search()}
          >
            <RefreshCw />
            {t.refresh}
          </Button>
        }
      />
      {(error || result || searchError) && (
        <div className="flex shrink-0 flex-col gap-2 px-6 pt-4">
          {searchError && (
            <Callout tone="danger" icon={<AlertTriangle />}>
              {fmt(t.searchError, searchError)}
            </Callout>
          )}
          {error && (
            <Callout tone="danger" icon={<AlertTriangle />}>
              {error}
            </Callout>
          )}
          {result && <MergeResult loc={loc} language={currentLang} result={result} onDismiss={duplicates.dismissResult} onError={showError} />}
        </div>
      )}
      {groups === null && isSearching && <LoadingBlock label={t.scanning} />}
      {groups?.length === 0 && (
        <ModalBody>
          <EmptyState icon={<CheckCircle2 />} title={t.noDuplicates} description={t.noDuplicatesDesc} />
        </ModalBody>
      )}
      {groups && groups.length > 0 && (
        <DuplicateBrowser
          loc={loc}
          language={currentLang}
          groups={groups}
          duplicates={duplicates}
          onPlayTrack={onPlayTrack}
          onError={showError}
        />
      )}
    </ModalShell>
  );
}

interface MergeResultProps {
  loc: Translations;
  language: Language;
  result: DuplicateMergeResult;
  onDismiss: () => void;
  onError: (error: unknown) => void;
}

function MergeResult({ loc, language, result, onDismiss, onError }: MergeResultProps) {
  const t = loc.duplicateFinder;
  const count = result.mergedPaths.length;
  const format = (value: number) => value.toLocaleString(intlLocale(language));
  return (
    <Callout tone={count > 0 ? 'green' : 'amber'} icon={count > 0 ? <CheckCircle2 /> : <AlertTriangle />}>
      <div className="flex flex-wrap items-center gap-3">
        <div role="status" className="min-w-60 flex-1">
          <p className="font-semibold tabular-nums">{fmt(t.merged, format(count))}</p>
          {result.cancelled && <p>{t.stopped}</p>}
          {result.skipped > 0 && <p>{fmt(t.skipped, format(result.skipped))}</p>}
          {count > 0 && <p className="text-fg-secondary">{t.mergedHint}</p>}
        </div>
        {count > 0 && (
          <CopyListButton loc={loc} paths={() => result.mergedPaths} onError={onError}>
            {t.copyMerged}
          </CopyListButton>
        )}
        <IconButton size="sm" label={loc.common.close} onClick={onDismiss}>
          <X />
        </IconButton>
      </div>
    </Callout>
  );
}

interface DuplicateBrowserProps {
  loc: Translations;
  language: Language;
  groups: DuplicateGroup[];
  duplicates: ReturnType<typeof useDuplicates>;
  onPlayTrack: (path: string) => void;
  onError: (error: unknown) => void;
}

/** The tabs with the songs, what is ticked in them, and the button that merges it. */
function DuplicateBrowser({ loc, language, groups, duplicates, onPlayTrack, onError }: DuplicateBrowserProps) {
  const t = loc.duplicateFinder;
  const panelId = useId();
  const [folder, setFolder] = useState<string | null>(null);
  const [choices, setChoices] = useState(DEFAULT_CHOICES);
  const [query, setQuery] = useState('');
  const byKind = useMemo(() => songsByKind(groups), [groups]);
  const firstKind = DUPLICATE_KINDS.find((kind) => byKind[kind].length > 0) ?? 'identical';
  const [kind, setKind] = useState<DuplicateKind>(firstKind);

  // A new search brings new objects, also for the songs that were there before.
  const [chosenFor, setChosenFor] = useState(groups);
  if (chosenFor !== groups) {
    setChosenFor(groups);
    setChoices(carryOver(choices, chosenFor, groups, folder));
    if (byKind[kind].length === 0) setKind(firstKind);
  }

  const songs = byKind[kind];
  const deferredQuery = useDeferredValue(query);
  const found = useMemo(() => searchSongs(songs, deferredQuery), [songs, deferredQuery]);
  const selection = useMemo(() => selectionOf(choices, songs), [choices, songs]);
  const allTicked = useMemo(() => found.length > 0 && found.every((group) => isTicked(choices, group)), [choices, found]);
  const numberFormat = useMemo(() => new Intl.NumberFormat(intlLocale(language)), [language]);
  const formatCount = (count: number) => numberFormat.format(count);
  const isMerging = duplicates.progress !== null;

  const update = (change: (prev: DuplicateChoices) => DuplicateChoices) => setChoices(change);
  const actions: DuplicateActions = {
    onTick: (group, on) => update((prev) => tickSongs(prev, [group], on)),
    onKeep: (group, file) => update((prev) => pickFile(prev, group, file)),
    onPlay: onPlayTrack,
    onShowInFolder: (path) => void invoke('open_containing_folder', { filePath: path }).catch(onError),
  };

  return (
    <>
      <div className="flex shrink-0 flex-col gap-3 px-6 py-4">
        <SegmentedControl
          label={t.kindsLabel}
          panelId={panelId}
          value={kind}
          onChange={setKind}
          className="self-start"
          items={DUPLICATE_KINDS.map((value) => ({
            value,
            label: (
              <>
                {t.kinds[value]}
                <span className="font-normal tabular-nums opacity-75">{formatCount(byKind[value].length)}</span>
              </>
            ),
          }))}
        />
        <p className="text-ui text-fg-muted">{t.kindHints[kind]}</p>
        <DuplicateToolbar
          loc={loc}
          query={query}
          onQuery={setQuery}
          folder={folder}
          onFolder={(next) => {
            setFolder(next);
            update((prev) => preferFolder(prev, groups, next));
          }}
          onError={onError}
          allTicked={allTicked}
          onTickAll={(on) => update((prev) => (found === songs ? tickKind(prev, kind, on) : tickSongs(prev, found, on)))}
          hasSongs={found.length > 0}
          disabled={isMerging}
        />
      </div>
      {found.length === 0 ? (
        <div id={panelId} role="tabpanel" aria-labelledby={tabIdOf(panelId, kind)} className="min-h-0 flex-1">
          <EmptyState
            icon={songs.length > 0 ? <Search /> : <CheckCircle2 />}
            title={songs.length > 0 ? t.noMatches : t.kindEmpty}
          />
        </div>
      ) : (
        <DuplicateList
          id={panelId}
          role="tabpanel"
          aria-labelledby={tabIdOf(panelId, kind)}
          loc={loc}
          groups={found}
          choices={choices}
          actions={actions}
          disabled={isMerging}
          resetKey={`${kind} ${deferredQuery}`}
        />
      )}
      <DuplicateFooter
        loc={loc}
        selection={selection}
        formatCount={formatCount}
        progress={duplicates.progress}
        isStopping={duplicates.isStopping}
        disabled={duplicates.isSearching}
        onMerge={() => void duplicates.merge(selection.songs, selection.extras)}
        onStop={() => void duplicates.stop()}
        onError={onError}
      />
    </>
  );
}
