// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addI18nKey,
  auditI18n,
  readLocale,
  removeI18nKeys,
  renameI18nKey,
  syncI18n,
  writeLocale,
} from './i18n.mjs';

let root;

const writeFile = (rel, content) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
};

const seedFixture = () => {
  writeFile(
    'src/i18n.ts',
    `export const supportedLanguages = [
  { code: 'en', label: 'English' },
  { code: 'pl', label: 'Polski' },
  { code: 'de', label: 'Deutsch' },
] as const;`,
  );
  writeLocale(root, 'en', {
    nav: { library: 'Library', queue: 'Queue' },
    settings: { nav: { audio: 'Audio' } },
    common: { greet: 'Hello {0}', brand: 'ReplayGain', unusedKey: 'Unused label' },
  });
  writeLocale(root, 'pl', {
    nav: { library: 'Biblioteka', queue: 'Kolejka' },
    settings: { nav: { audio: 'Dźwięk' } },
    common: { greet: 'Cześć {0}', brand: 'ReplayGain', unusedKey: 'Nieużywana' },
  });
  writeLocale(root, 'de', {
    nav: { library: 'Bibliothek', queue: 'Warteschlange' },
    settings: { nav: { audio: 'Audio' } },
    common: { greet: 'Hallo {0}', brand: 'ReplayGain', unusedKey: 'Unbenutzt' },
  });
  writeFile(
    'src/App.tsx',
    `export const labels = [t.nav.library, t.nav.queue, t.settings.nav.audio, t.common.greet, t.common.brand];`,
  );
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-cli-test-'));
  seedFixture();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('auditI18n', () => {
  it('passes cleanly on a synchronized fixture', () => {
    const res = auditI18n(root);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.stats.enLeafKeys).toBe(6);
  });

  it('detects missing, stale, empty, placeholder mismatch, and label budget errors', () => {
    writeLocale(root, 'pl', {
      nav: { library: 'Bardzo długa nazwa nawigacji', queue: '' },
      settings: { nav: { audio: 'Dźwięk' } },
      common: { greet: 'Cześć {1}', stale: 'Extra' },
    });
    const res = auditI18n(root);
    expect(res.errors.some((e) => e.includes('Missing key') && e.includes('common.brand'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Stale extra key') && e.includes('common.stale'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Empty string') && e.includes('nav.queue'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Placeholder mismatch') && e.includes('common.greet'))).toBe(true);
    expect(res.errors.some((e) => e.includes('exceeds 20 chars') && e.includes('nav.library'))).toBe(true);
  });

  it('reports key-order drift, unused keys, and untranslated strings while respecting allowlist', () => {
    writeLocale(root, 'de', {
      common: { unusedKey: 'Unused label', brand: 'ReplayGain', greet: 'Hallo {0}' },
      settings: { nav: { audio: 'Audio' } },
      nav: { queue: 'Warteschlange', library: 'Bibliothek' },
    });
    const res = auditI18n(root, { unused: true, untranslated: true });
    expect(res.errors).toEqual([]);
    expect(res.stats.orderDrift.de).toBeGreaterThan(0);
    expect(res.stats.unusedKeys).toEqual(['common.unusedKey']);
    expect(res.stats.untranslated.de).toEqual(['common.unusedKey']);
  });
});

describe('syncI18n', () => {
  it('reorders keys to match en.json and respects --dry-run', () => {
    writeLocale(root, 'de', {
      common: { unusedKey: 'Unbenutzt', brand: 'ReplayGain', greet: 'Hallo {0}', extra: 'Keep me' },
      settings: { nav: { audio: 'Audio' } },
      nav: { queue: 'Warteschlange', library: 'Bibliothek' },
    });
    const dry = syncI18n(root, { dryRun: true });
    expect(dry.find((r) => r.lang === 'de')?.changed).toBe(true);
    expect(Object.keys(readLocale(root, 'de'))).toEqual(['common', 'settings', 'nav']);

    syncI18n(root);
    const syncedDe = readLocale(root, 'de');
    expect(Object.keys(syncedDe)).toEqual(['nav', 'settings', 'common']);
    expect(Object.keys(syncedDe.common)).toEqual(['greet', 'brand', 'unusedKey', 'extra']);
  });

  it('supports pruneStale and fillMissing', () => {
    writeLocale(root, 'pl', {
      nav: { library: 'Biblioteka' },
      settings: { nav: { audio: 'Dźwięk' } },
      common: { greet: 'Cześć {0}', stale: 'Remove' },
    });
    const report = syncI18n(root, { pruneStale: true, fillMissing: true });
    const plReport = report.find((r) => r.lang === 'pl');
    expect(plReport?.pruned).toBe(1);
    expect(plReport?.filled).toBe(3);

    const pl = readLocale(root, 'pl');
    expect(pl.nav.queue).toBe('Queue');
    expect(pl.common.stale).toBeUndefined();
    expect(pl.common.brand).toBe('ReplayGain');
  });
});

describe('addI18nKey', () => {
  it('adds a nested key across all locales with --fill-en', () => {
    const res = addI18nKey(root, 'player.newLabel', { en: 'Speed {0}x', pl: 'Prędkość {0}x' }, { fillEn: true });
    expect(res.filledWithEn).toEqual(['de']);
    expect(readLocale(root, 'en').player.newLabel).toBe('Speed {0}x');
    expect(readLocale(root, 'pl').player.newLabel).toBe('Prędkość {0}x');
    expect(readLocale(root, 'de').player.newLabel).toBe('Speed {0}x');
  });

  it('rejects placeholder mismatch and over-budget nav labels without writing any file', () => {
    expect(() =>
      addI18nKey(root, 'common.bad', { en: 'Hi {0}', pl: 'Cześć', de: 'Hallo {0}' }),
    ).toThrow(/Placeholder mismatch/);
    expect(readLocale(root, 'en').common.bad).toBeUndefined();

    expect(() =>
      addI18nKey(root, 'nav.library', { en: 'This label is way too long for nav' }, { fillEn: true, overwrite: true }),
    ).toThrow(/exceeds 20 chars/);
    expect(readLocale(root, 'en').nav.library).toBe('Library');
  });
});

describe('keys below an existing text', () => {
  it('are refused instead of replacing the text', () => {
    expect(() => addI18nKey(root, 'common.brand.short', { en: 'RG' }, { fillEn: true })).toThrow(/'common.brand' is a text/);
    expect(() => renameI18nKey(root, 'nav.queue', 'common.brand.queue')).toThrow(/'common.brand' is a text/);
    expect(readLocale(root, 'en').common.brand).toBe('ReplayGain');
    expect(readLocale(root, 'en').nav.queue).toBe('Queue');
  });
});

describe('renameI18nKey', () => {
  it('renames keys and subtrees across all locales and reports src/ references', () => {
    const leafRes = renameI18nKey(root, 'common.greet', 'common.welcome');
    expect(leafRes.updated).toEqual(['en', 'pl', 'de']);
    expect(leafRes.refs).toEqual(['src/App.tsx']);
    expect(readLocale(root, 'pl').common.welcome).toBe('Cześć {0}');
    expect(readLocale(root, 'pl').common.greet).toBeUndefined();
    expect(Object.keys(readLocale(root, 'en').common)).toEqual(['welcome', 'brand', 'unusedKey']);

    renameI18nKey(root, 'settings.nav', 'settings.rail');
    expect(readLocale(root, 'de').settings.rail.audio).toBe('Audio');
    expect(readLocale(root, 'de').settings.nav).toBeUndefined();
  });
});

describe('removeI18nKeys', () => {
  it('guards referenced keys unless --force is passed and prunes empty parents', () => {
    expect(() => removeI18nKeys(root, ['nav.library'])).toThrow(/Refusing to remove referenced/);
    expect(readLocale(root, 'en').nav.library).toBe('Library');

    removeI18nKeys(root, ['common.unusedKey']);
    expect(readLocale(root, 'en').common.unusedKey).toBeUndefined();

    removeI18nKeys(root, ['settings.nav.audio'], { force: true });
    expect(readLocale(root, 'en').settings).toBeUndefined();
  });
});
