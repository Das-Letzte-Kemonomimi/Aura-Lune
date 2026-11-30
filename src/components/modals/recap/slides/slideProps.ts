import type { Language, Translations } from '../../../../i18n';
import type { Recap } from '../../../../types/recap';
import type { StatsFormat } from '../../../../views/stats/statsFormat';

/** What every slide needs. */
export interface SlideProps {
  recap: Recap;
  loc: Translations;
  format: StatsFormat;
  language: Language;
}
