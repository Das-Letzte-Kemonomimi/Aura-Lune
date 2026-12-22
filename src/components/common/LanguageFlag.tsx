import React from 'react';
import GB from 'country-flag-icons/react/3x2/GB';
import PL from 'country-flag-icons/react/3x2/PL';
import DE from 'country-flag-icons/react/3x2/DE';
import FI from 'country-flag-icons/react/3x2/FI';
import ES from 'country-flag-icons/react/3x2/ES';
import BR from 'country-flag-icons/react/3x2/BR';
import FR from 'country-flag-icons/react/3x2/FR';
import RU from 'country-flag-icons/react/3x2/RU';
import JP from 'country-flag-icons/react/3x2/JP';
import CN from 'country-flag-icons/react/3x2/CN';
import type { Language } from '../../i18n';
import { cn } from '../../utils/cn';
import { Landmark } from '../ui/icons';

type FlagComponent = typeof GB;

const flagComponents: Record<Exclude<Language, 'la'>, FlagComponent> = {
  en: GB,
  pl: PL,
  de: DE,
  fi: FI,
  es: ES,
  'pt-BR': BR,
  fr: FR,
  ru: RU,
  ja: JP,
  'zh-CN': CN,
};

interface LanguageFlagProps {
  code: Language;
  className?: string;
}

/** Renders a cross-platform SVG flag (or landmark icon for Latin) instead of emoji flags. */
export const LanguageFlag: React.FC<LanguageFlagProps> = ({ code, className }) => {
  if (code === 'la') {
    return (
      <Landmark
        size={14}
        aria-hidden="true"
        className={cn('shrink-0 text-fg-secondary', className)}
      />
    );
  }
  const Flag = flagComponents[code];
  return (
    <Flag
      aria-hidden="true"
      className={cn('inline-block h-3 w-4.5 shrink-0 rounded-[2px] object-cover', className)}
    />
  );
};
