import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { resetSettingsData } from '../../state/settingsData';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';
import { ROMAJI_MODE_STORAGE_KEY, type RomajiMode } from './lyricsModel';
import { resetLyricReadingsForTests, romajiLine, type LyricWord } from './lyricReadings';
import { resetLyricsStoreForTests } from './lyricsStore';
import { LyricsView } from './LyricsView';

const word = (text: string, reading: string | null, spoken: string | null = reading): LyricWord => ({
  parts: [{ text, reading }],
  spoken,
  phrase_start: true,
});

const LINE = '夢を見る';
const WORDS: LyricWord[] = [
  word('夢', 'ゆめ'),
  word('を', null, 'お'),
  { parts: [{ text: '見', reading: 'み' }, { text: 'る', reading: null }], spoken: 'みる', phrase_start: true },
];

describe('romajiLine', () => {
  it('spells words by their readings, with spaces between them', () => {
    expect(romajiLine(LINE, WORDS)).toBe('yume o miru');
  });

  it('gives no half-finished romaji for a kanji it cannot read', () => {
    expect(romajiLine(LINE, undefined)).toBeNull();
    expect(romajiLine('麤を', [word('麤', null, null), word('を', null, 'お')])).toBeNull();
    expect(romajiLine('ゆめ', undefined)).toBe('yume');
  });
});

describe('Japanese lyrics', () => {
  const loc = getTranslations('en');
  let installed = false;

  function mockLyrics(texts: string[]) {
    invokeMock.mockImplementation(async (command: string, args?: unknown) => {
      switch (command) {
        case 'get_lyrics':
          return { is_synced: true, lines: texts.map((text, i) => ({ time_ms: i * 1000, text })), plain_lyrics: null, source: 'lrclib' };
        case 'annotate_lyrics':
          return installed ? (args as { lines: string[] }).lines.map((line) => (line === LINE ? WORDS : [word(line, null, line)])) : null;
        case 'list_ai_models':
          return [{ id: 'ipadic', name: 'IPADIC', task_type: 'LyricsReading', file_size: 10 * 1024 * 1024, file_path: '/models/ipadic', is_installed: installed }];
        case 'download_ai_model':
          installed = true;
      }
      return undefined;
    });
  }

  function show(mode: RomajiMode) {
    localStorage.setItem(ROMAJI_MODE_STORAGE_KEY, mode);
    return render(<LyricsView trackTitle="Song" trackArtist="Artist" currentPositionMs={0} onSeek={vi.fn()} />);
  }

  beforeEach(() => {
    HTMLElement.prototype.scrollTo = vi.fn() as unknown as typeof HTMLElement.prototype.scrollTo;
    localStorage.clear();
    resetLyricsStoreForTests();
    resetLyricReadingsForTests();
    resetSettingsData();
    installed = false;
  });
  afterEach(cleanup);

  it('puts the reading over the kanji and leaves the kana alone', async () => {
    installed = true;
    mockLyrics([LINE, LINE]);
    const { container } = show('furigana');
    await waitFor(() => expect(container.querySelectorAll('ruby')).toHaveLength(4));
    expect([...container.querySelectorAll('rt')].slice(0, 2).map((rt) => rt.textContent)).toEqual(['ゆめ', 'み']);
    // A repeated line is looked up once.
    expect(invokeMock).toHaveBeenCalledWith('annotate_lyrics', { lines: [LINE] });
  });

  it('offers the dictionary and shows the readings as soon as it is there', async () => {
    mockLyrics([LINE]);
    show('dual');
    fireEvent.click(await screen.findByRole('button', { name: fmt(loc.aiModels.downloadBtn, 10) }));
    expect(await screen.findByText('yume o miru')).toBeTruthy();
    expect(screen.queryByText(loc.lyricsView.dictionaryOffer)).toBeNull();
  });

  it('keeps a dismissed offer away until another mode is chosen', async () => {
    mockLyrics([LINE]);
    show('furigana');
    await screen.findByText(loc.lyricsView.dictionaryOffer);
    fireEvent.click(screen.getByRole('button', { name: loc.common.close }));
    expect(screen.queryByText(loc.lyricsView.dictionaryOffer)).toBeNull();
    fireEvent.click(screen.getByTitle(/Lyrics Romanization/));
    expect(await screen.findByText(loc.lyricsView.dictionaryOffer)).toBeTruthy();
  });

  it('treats Han characters without any kana as Chinese', async () => {
    mockLyrics(['月亮代表', '我的心']);
    show('dual');
    await screen.findByText('我的心');
    await act(async () => {});
    expect(screen.queryByTitle(/Lyrics Romanization/)).toBeNull();
    expect(invokeMock).not.toHaveBeenCalledWith('annotate_lyrics', expect.anything());
  });
});
