import { LanguageFlag } from '../../../components/common/LanguageFlag';
import { Chip } from '../../../components/ui';
import { supportedLanguages, type Language, type Translations } from '../../../i18n';

export interface WelcomeStepProps {
  loc: Translations;
  language: Language;
  onLanguageChange: (language: Language) => void;
}

/** Step 1: the interface language and the as-is notice. */
export function WelcomeStep({ loc, language, onLanguageChange }: WelcomeStepProps) {
  const text = loc.onboarding;
  return (
    <>
      <div role="group" aria-label={text.language} className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(44),1fr))] gap-2">
        {supportedLanguages.map(({ code, label }) => (
          <Chip
            key={code}
            lang={code}
            size="md"
            pressed={language === code}
            onClick={() => onLanguageChange(code)}
            className="justify-start gap-2.5 px-3.5 py-3 text-left whitespace-normal"
          >
            <LanguageFlag code={code} /> {label}
          </Chip>
        ))}
      </div>
      <p className="text-xs leading-normal text-fg-secondary">{text.disclaimer}</p>
    </>
  );
}
