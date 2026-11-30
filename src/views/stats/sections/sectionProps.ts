import type { Language, Translations } from '../../../i18n';
import type { Recap } from '../../../types/recap';
import type { StatsFormat } from '../statsFormat';

/** What every data section needs: the recap, the dictionary and the locale-aware formatters. */
export interface SectionProps {
  recap: Recap;
  loc: Translations;
  format: StatsFormat;
}

export interface LanguageProps {
  language: Language;
}
