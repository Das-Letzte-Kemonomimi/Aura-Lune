/**
 * Transliteration engine for Japanese text to the Latin alphabet (Hepburn romanisation).
 * Handles Hiragana, Katakana, digraphs (youon), double consonants (sokuon) and long vowels.
 */

// Kana pairs with a small second character, and single kana. Katakana is looked up as its Hiragana twin.
const DIGRAPHS: Partial<Record<string, string>> = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho',
  にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo',
  りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
  びゃ: 'bya', びゅ: 'byu', びょ: 'byo',
  ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  しぇ: 'she', ちぇ: 'che',
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo',
  てぃ: 'ti', でぃ: 'di',
};

// Katakana without a Hiragana twin of the same sound
const KATAKANA_ONLY: Partial<Record<string, string>> = {
  ウィ: 'wi', ウェ: 'we', ウォ: 'wo',
  ヴァ: 'va', ヴィ: 'vi', ヴェ: 've', ヴォ: 'vo',
  ヷ: 'va', ヸ: 'vi', ヹ: 've', ヺ: 'vo', ヵ: 'ka', ヶ: 'ke',
  ㇰ: 'ku', ㇱ: 'shi', ㇲ: 'su', ㇳ: 'to', ㇴ: 'nu', ㇵ: 'ha', ㇶ: 'hi', ㇷ: 'fu',
  ㇸ: 'he', ㇹ: 'ho', ㇺ: 'mu', ㇻ: 'ra', ㇼ: 'ri', ㇽ: 'ru', ㇾ: 're', ㇿ: 'ro',
};

const SINGLE_KANA: Partial<Record<string, string>> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', を: 'wo', ん: 'n',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
  ゃ: 'ya', ゅ: 'yu', ょ: 'yo', ゎ: 'wa',
  ゐ: 'i', ゑ: 'e', ゔ: 'vu',
};

// Japanese punctuation
const JAPANESE_PUNCTUATION: Partial<Record<string, string>> = {
  '、': ', ',
  '。': '. ',
  '！': '! ',
  '？': '? ',
  '「': '"',
  '」': '"',
  '『': "'",
  '』': "'",
  '・': ' ',
  '〜': '~',
  '～': '~',
  '　': ' ',
};

/** Whether a text contains Japanese script (Hiragana, Katakana or Kanji). */
export function hasJapaneseCharacters(text: string): boolean {
  return /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FAF]/.test(text);
}

/** Whether a text has characters that kana alone cannot give the sound of. */
export function hasKanji(text: string): boolean {
  return /[\p{Script=Han}々〆]/u.test(text);
}

function lookUp(kana: string): string | undefined {
  const hiragana = kana.replace(/[ァ-ヴ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60));
  return KATAKANA_ONLY[kana] ?? DIGRAPHS[hiragana] ?? SINGLE_KANA[hiragana];
}

/** The syllable at `start` of `text` and how many characters it takes; `null` for anything but kana. */
function syllableAt(text: string, start: number): { romaji: string; length: number } | null {
  for (const length of [2, 1]) {
    const romaji = lookUp(text.slice(start, start + length));
    if (romaji) return { romaji, length };
  }
  return null;
}

/**
 * Transliterates Japanese text (Hiragana, Katakana) to the Latin alphabet (Hepburn romaji).
 * Latin characters, digits and characters without a direct equivalent are kept.
 */
export function toRomaji(input: string): string {
  // NFKC: half-width katakana (ｱｲｳ, ｶﾞ), full-width Latin and compatibility forms -> canonical kana.
  const text = input.normalize('NFKC');
  let result = '';
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === 'ー') {
      // The long vowel mark repeats the vowel before it.
      result += /[aiueo]$/i.exec(result)?.[0].toLowerCase() ?? '-';
      i += 1;
    } else if (char === 'っ' || char === 'ッ') {
      // The small tsu doubles the next consonant; `ch` becomes `tch` (e.g. mat-cha).
      const next = syllableAt(text, i + 1)?.romaji ?? '';
      if (/^[^aiueo]/.test(next)) result += next.startsWith('ch') ? 't' : next[0];
      i += 1;
    } else {
      const syllable = syllableAt(text, i);
      result += syllable?.romaji ?? JAPANESE_PUNCTUATION[char] ?? char;
      i += syllable?.length ?? 1;
    }
  }
  return result.replace(/\s+/g, ' ').trim();
}
