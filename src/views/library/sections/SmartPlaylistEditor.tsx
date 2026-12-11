import React, { useEffect, useId, useState } from 'react';
import type { SmartPlaylistsApi } from '../../../hooks/useSmartPlaylists';
import type { Translations } from '../../../i18n';
import type { SmartField, SmartSortField } from '../../../types/smartPlaylist';
import { fmt } from '../../../utils/fmt';
import {
  Button,
  ConfirmDialog,
  FieldLabel,
  IconButton,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  SegmentedControl,
  Select,
  TextField,
} from '../../../components/ui';
import { Check, ListFilter, Plus, Trash2, X } from '../../../components/ui/icons';
import {
  SMART_FIELDS,
  SMART_OPS,
  SMART_SORT_FIELDS,
  draftToRules,
  newRuleDraft,
  type SmartDraft,
  type SmartOp,
  type SmartRuleDraft,
} from './smartPlaylistModel';

const PREVIEW_DELAY_MS = 250;

interface SmartPlaylistEditorProps {
  loc: Translations;
  api: SmartPlaylistsApi;
  draft: SmartDraft;
}

interface RuleRowProps {
  loc: Translations;
  rule: SmartRuleDraft;
  onChange: (rule: SmartRuleDraft) => void;
  onRemove: () => void;
}

const RuleRow: React.FC<RuleRowProps> = ({ loc, rule, onChange, onRemove }) => {
  const t = loc.smartPlaylists;
  const isDate = rule.field === 'last_played' || rule.field === 'date_added';
  const isText = rule.field === 'genre' || rule.field === 'format' || rule.field === 'key';

  return (
    <li className="flex flex-wrap items-center gap-2">
      <Select<SmartField>
        size="sm"
        aria-label={t.fieldLabel}
        className="w-40"
        value={rule.field}
        options={SMART_FIELDS.map((field) => ({ value: field, label: t.fields[field] }))}
        // The old comparison and value rarely make sense for another property.
        onChange={(field) => onChange({ ...newRuleDraft(field), uid: rule.uid })}
      />
      {rule.field !== 'favorite' && (
        <Select<SmartOp>
          size="sm"
          aria-label={t.opLabel}
          className="w-40"
          value={rule.op}
          options={SMART_OPS[rule.field].map((op) => ({ value: op, label: t.ops[op] }))}
          onChange={(op) => onChange({ ...rule, op })}
        />
      )}
      {rule.field === 'favorite' ? (
        <Select
          size="sm"
          aria-label={t.valueLabel}
          className="w-28"
          value={rule.value}
          options={[
            { value: 'true', label: t.yes },
            { value: 'false', label: t.no },
          ]}
          onChange={(value) => onChange({ ...rule, value })}
        />
      ) : (
        <>
          <TextField
            size="sm"
            aria-label={t.valueLabel}
            inputMode={isText ? 'text' : 'numeric'}
            placeholder={rule.field === 'key' ? t.keyPlaceholder : undefined}
            className={isText ? 'w-40' : 'w-20'}
            value={rule.value}
            onChange={(e) => onChange({ ...rule, value: e.target.value })}
          />
          {rule.op === 'between' && (
            <>
              <span aria-hidden="true" className="text-fg-muted">–</span>
              <TextField
                size="sm"
                aria-label={t.valueToLabel}
                inputMode="numeric"
                className="w-20"
                value={rule.value2}
                onChange={(e) => onChange({ ...rule, value2: e.target.value })}
              />
            </>
          )}
          {isDate && <span className="text-ui text-fg-muted">{t.days}</span>}
        </>
      )}
      <IconButton size="sm" className="ml-auto" label={t.removeRule} onClick={onRemove}>
        <X />
      </IconButton>
    </li>
  );
};

/** Creates or edits one smart playlist, with a live count of what it would contain. */
export const SmartPlaylistEditor: React.FC<SmartPlaylistEditorProps> = ({ loc, api, draft }) => {
  const t = loc.smartPlaylists;
  const id = useId();
  const [isSaving, setIsSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [preview, setPreview] = useState<{ key: string; count: number } | null>(null);
  const { countMatches, setDraft } = api;

  const rules = draftToRules(draft);
  const rulesKey = rules ? JSON.stringify(rules) : null;

  useEffect(() => {
    if (!rulesKey) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      countMatches(JSON.parse(rulesKey))
        .then((count) => {
          if (!cancelled) setPreview({ key: rulesKey, count });
        })
        // Saving reports the reason; the preview just stays empty.
        .catch(() => {});
    }, PREVIEW_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [rulesKey, countMatches]);

  const update = (patch: Partial<SmartDraft>) => setDraft({ ...draft, ...patch });
  const canSave = Boolean(draft.name.trim() && rules) && !isSaving;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rules || !canSave) return;
    setIsSaving(true);
    try {
      await api.save(draft.id, draft.name, rules);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = () => {
    setConfirmingDelete(false);
    if (draft.id !== null) void api.remove(draft.id, draft.name);
  };

  return (
    <>
      <ModalShell onClose={api.close} size="lg" labelledBy={`${id}-title`}>
        <ModalHeader
          titleId={`${id}-title`}
          title={draft.id === null ? t.new : t.edit}
          subtitle={t.subtitle}
          icon={<ListFilter size={20} />}
          onClose={api.close}
          closeLabel={loc.common.close}
        />

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-col">
          <ModalBody className="flex flex-col gap-4">
            <div>
              <FieldLabel htmlFor={`${id}-name`}>{t.name}</FieldLabel>
              <TextField
                id={`${id}-name`}
                autoFocus
                placeholder={t.namePlaceholder}
                value={draft.name}
                onChange={(e) => update({ name: e.target.value })}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="label-caps">{t.matchLabel}</span>
              <SegmentedControl
                size="sm"
                tone="cyan"
                label={t.matchLabel}
                value={draft.matchMode}
                onChange={(matchMode) => update({ matchMode })}
                items={[
                  { value: 'all', label: t.matchAll },
                  { value: 'any', label: t.matchAny },
                ]}
              />
            </div>

            {draft.rules.length === 0 ? (
              <p className="text-ui text-fg-muted">{t.noRules}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {draft.rules.map((rule) => (
                  <RuleRow
                    key={rule.uid}
                    loc={loc}
                    rule={rule}
                    onChange={(next) => update({ rules: draft.rules.map((r) => (r.uid === next.uid ? next : r)) })}
                    onRemove={() => update({ rules: draft.rules.filter((r) => r.uid !== rule.uid) })}
                  />
                ))}
              </ul>
            )}
            <Button size="sm" className="self-start" onClick={() => update({ rules: [...draft.rules, newRuleDraft('genre')] })}>
              <Plus /> {t.addRule}
            </Button>

            <div className="flex flex-wrap items-start gap-3 border-t border-line pt-4">
              <div>
                <FieldLabel htmlFor={`${id}-sort`}>{t.sortLabel}</FieldLabel>
                <Select<SmartSortField | 'none'>
                  id={`${id}-sort`}
                  size="sm"
                  className="w-48"
                  value={draft.sortField}
                  options={[
                    { value: 'none', label: t.sortNone },
                    ...SMART_SORT_FIELDS.map((field) => ({ value: field, label: t.sorts[field] })),
                  ]}
                  onChange={(sortField) => update({ sortField })}
                />
              </div>
              {draft.sortField !== 'none' && draft.sortField !== 'random' && (
                <Select
                  size="sm"
                  aria-label={t.directionLabel}
                  className="w-40 self-end"
                  value={draft.descending ? 'desc' : 'asc'}
                  options={[
                    { value: 'asc', label: t.ascending },
                    { value: 'desc', label: t.descending },
                  ]}
                  onChange={(direction) => update({ descending: direction === 'desc' })}
                />
              )}
              <div>
                <FieldLabel htmlFor={`${id}-limit`}>{t.limitLabel}</FieldLabel>
                <TextField
                  id={`${id}-limit`}
                  size="sm"
                  inputMode="numeric"
                  placeholder={t.limitPlaceholder}
                  className="w-32"
                  value={draft.limit}
                  onChange={(e) => update({ limit: e.target.value })}
                />
              </div>
            </div>
          </ModalBody>

          <ModalFooter>
            <span role="status" className="mr-auto text-ui text-fg-muted">
              {!rulesKey ? t.incomplete : preview?.key === rulesKey ? fmt(t.matchCount, String(preview.count)) : ''}
            </span>
            {draft.id !== null && (
              <Button variant="tinted" tone="red" onClick={() => setConfirmingDelete(true)}>
                <Trash2 /> {t.delete}
              </Button>
            )}
            <Button onClick={api.close}>{loc.common.cancel}</Button>
            <Button type="submit" variant="primary" disabled={!canSave}>
              <Check /> {loc.common.save}
            </Button>
          </ModalFooter>
        </form>
      </ModalShell>
      <ConfirmDialog
        open={confirmingDelete}
        onClose={() => setConfirmingDelete(false)}
        onConfirm={handleDelete}
        title={t.delete}
        message={fmt(t.deleteConfirm, draft.name)}
        confirmLabel={t.delete}
        cancelLabel={loc.common.cancel}
        icon={<Trash2 />}
      />
    </>
  );
};
