import { ThemeCard } from '../../../components/common/ThemeCard';
import { Button, ConfirmButton, IconButton, SettingsGroup } from '../../../components/ui';
import { Download, RotateCcw, Trash2, Upload } from '../../../components/ui/icons';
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
  const { themeFiles: t } = loc;

  return (
    <SettingsGroup
      label={loc.settings.themes}
      actions={
        <Button size="sm" onClick={onImportTheme}>
          <Upload /> {t.import}
        </Button>
      }
    >
      {themes.length > 0 && (
        // Wide enough for the swatches with two buttons beside them.
        <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(52),1fr))] gap-2 p-3">
          {themes.map((theme) => (
            <div key={theme.id} className="relative flex min-w-0">
              <ThemeCard theme={theme} active={currentTheme?.id === theme.id} onSelect={onSelectTheme} loc={loc} />
              <div className="absolute right-2 bottom-2 flex">
                <IconButton size="sm" label={fmt(t.export, theme.name)} onClick={() => onExportTheme(theme)}>
                  <Download />
                </IconButton>
                <ConfirmButton
                  iconLabel={fmt(theme.builtin ? t.restore : t.delete, theme.name)}
                  question={fmt(theme.builtin ? t.restoreMessage : t.deleteMessage, theme.name)}
                  confirmLabel={theme.builtin ? t.restoreConfirm : t.deleteConfirm}
                  cancelLabel={loc.common.cancel}
                  onConfirm={() => (theme.builtin ? onRestoreTheme : onDeleteTheme)(theme)}
                >
                  {theme.builtin ? <RotateCcw /> : <Trash2 />}
                </ConfirmButton>
              </div>
            </div>
          ))}
        </div>
      )}
    </SettingsGroup>
  );
}
