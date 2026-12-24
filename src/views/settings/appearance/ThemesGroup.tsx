import { useState } from 'react';
import { ThemeCard } from '../../../components/common/ThemeCard';
import { Button, ConfirmDialog, IconButton, MenuItem, Popover, SettingsGroup } from '../../../components/ui';
import { Download, MoreVertical, RotateCcw, Trash2, Upload } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { ListedTheme, Theme } from '../../../types/theme';
import { fmt } from '../../../utils/fmt';

export interface ThemesGroupProps {
  loc: Translations;
  themes: ListedTheme[];
  currentTheme?: Theme | null;
  onSelectTheme: (id: string) => void;
  onImportTheme: () => void;
  onExportTheme: (theme: Theme) => void;
  onDeleteTheme: (theme: Theme) => void;
  onRestoreTheme: (theme: Theme) => void;
}

/** The themes to pick from, with import, export, delete and restore. */
export function ThemesGroup({
  loc,
  themes,
  currentTheme,
  onSelectTheme,
  onImportTheme,
  onExportTheme,
  onDeleteTheme,
  onRestoreTheme,
}: ThemesGroupProps) {
  const [menuFor, setMenuFor] = useState<string | null>(null);
  /** Asks before a built-in theme is restored or an own one deleted. */
  const [confirming, setConfirming] = useState<ListedTheme | null>(null);
  const { themeFiles: t } = loc;

  const pick = (action: () => void) => () => {
    setMenuFor(null);
    action();
  };

  return (
    <>
      <SettingsGroup
        label={loc.settings.themes}
        actions={
          <Button size="sm" onClick={onImportTheme}>
            <Upload /> {t.import}
          </Button>
        }
      >
        {themes.length > 0 && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(44),1fr))] gap-2 p-3">
            {themes.map((theme) => (
              <div key={theme.id} className="relative flex min-w-0">
                <ThemeCard theme={theme} active={currentTheme?.id === theme.id} onSelect={onSelectTheme} loc={loc} />
                <div className="absolute right-2 bottom-2">
                  <Popover
                    open={menuFor === theme.id}
                    onClose={() => setMenuFor(null)}
                    fixed
                    align="end"
                    label={fmt(t.actions, theme.name)}
                    trigger={
                      <IconButton
                        size="sm"
                        label={fmt(t.actions, theme.name)}
                        onClick={() => setMenuFor((open) => (open === theme.id ? null : theme.id))}
                      >
                        <MoreVertical />
                      </IconButton>
                    }
                  >
                    <MenuItem icon={<Download size={14} />} onClick={pick(() => onExportTheme(theme))}>
                      {t.export}
                    </MenuItem>
                    {theme.builtin ? (
                      <MenuItem icon={<RotateCcw size={14} />} onClick={pick(() => setConfirming(theme))}>
                        {t.restore}
                      </MenuItem>
                    ) : (
                      <MenuItem danger icon={<Trash2 size={14} />} onClick={pick(() => setConfirming(theme))}>
                        {t.delete}
                      </MenuItem>
                    )}
                  </Popover>
                </div>
              </div>
            ))}
          </div>
        )}
      </SettingsGroup>

      {confirming && (
        <ConfirmDialog
          open
          onClose={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null);
            (confirming.builtin ? onRestoreTheme : onDeleteTheme)(confirming);
          }}
          title={confirming.builtin ? t.restoreTitle : t.deleteTitle}
          message={fmt(confirming.builtin ? t.restoreMessage : t.deleteMessage, confirming.name)}
          confirmLabel={confirming.builtin ? t.restoreConfirm : t.deleteConfirm}
          cancelLabel={loc.common.cancel}
          icon={confirming.builtin ? <RotateCcw /> : <Trash2 />}
        />
      )}
    </>
  );
}
