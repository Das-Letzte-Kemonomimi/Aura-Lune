import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import type { ListedTheme } from '../../../types/theme';
import { fmt } from '../../../utils/fmt';
import { ThemesGroup } from './ThemesGroup';

const loc = getTranslations('en');
const t = loc.themeFiles;

const theme = (id: string, name: string, builtin: boolean): ListedTheme => ({
  id,
  name,
  builtin,
  schema_version: 1,
  tokens: {} as ListedTheme['tokens'],
  background_ref: null,
  overlay_opacity: 0.4,
  blur_radius: 8,
  attribution: null,
});
const shipped = theme('cyber-kitsune', 'Cyber-Kitsune', true);
const own = theme('mine', 'Mine', false);

function renderGroup() {
  const actions = {
    onSelectTheme: vi.fn(),
    onImportTheme: vi.fn(),
    onExportTheme: vi.fn(),
    onDeleteTheme: vi.fn(),
    onRestoreTheme: vi.fn(),
  };
  render(<ThemesGroup loc={loc} themes={[shipped, own]} currentTheme={shipped} {...actions} />);
  return actions;
}

const openMenu = (name: string) => {
  const trigger = screen.getByRole('button', { name: fmt(t.actions, name) });
  fireEvent.click(trigger);
  return within(screen.getByRole('menu'));
};

afterEach(cleanup);

describe('ThemesGroup', () => {
  it('exports a theme without selecting it', () => {
    const actions = renderGroup();
    fireEvent.click(openMenu('Mine').getByRole('menuitem', { name: t.export }));
    expect(actions.onExportTheme).toHaveBeenCalledWith(own);
    expect(actions.onSelectTheme).not.toHaveBeenCalled();
  });

  it('deletes an own theme after a question', () => {
    const actions = renderGroup();
    fireEvent.click(openMenu('Mine').getByRole('menuitem', { name: t.delete }));
    expect(actions.onDeleteTheme).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t.deleteConfirm }));
    expect(actions.onDeleteTheme).toHaveBeenCalledWith(own);
  });

  it('restores a built-in theme after a question', () => {
    const actions = renderGroup();
    fireEvent.click(openMenu('Cyber-Kitsune').getByRole('menuitem', { name: t.restore }));
    fireEvent.click(screen.getByRole('button', { name: t.restoreConfirm }));
    expect(actions.onRestoreTheme).toHaveBeenCalledWith(shipped);
    expect(actions.onDeleteTheme).not.toHaveBeenCalled();
  });
});
