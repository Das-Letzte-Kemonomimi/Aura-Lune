import { useRef, useState } from 'react';
import { Globe, ChevronDown } from '../ui/icons';
import { LanguageFlag } from './LanguageFlag';
import { type Language, supportedLanguages, getTranslations, hasLoadedLocale, loadLocale } from '../../i18n';
import { Button, MenuItem, Popover } from '../ui';

interface LanguageSelectorProps {
  currentLang: Language;
  onLanguageChange: (lang: Language) => void;
}

/** Button showing the current language that opens a menu of the supported UI languages. */
export function LanguageSelector({ currentLang, onLanguageChange }: LanguageSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const pendingLangRef = useRef<Language | null>(null);
  const loc = getTranslations(currentLang);

  const handleSelectLanguage = (lang: Language) => {
    if (hasLoadedLocale(lang)) {
      pendingLangRef.current = null;
      onLanguageChange(lang);
      return;
    }
    pendingLangRef.current = lang;
    void loadLocale(lang).then(() => {
      if (pendingLangRef.current === lang) {
        pendingLangRef.current = null;
        onLanguageChange(lang);
      }
    });
  };

  const activeOption =
    supportedLanguages.find((l) => l.code === currentLang) || supportedLanguages[0];
  const title = `${loc.settings.language}: ${activeOption.label} (${activeOption.code})`;

  return (
    <div className="inline-flex">
      <Popover
        open={isOpen}
        onClose={() => setIsOpen(false)}
        closeOnSelect
        align="end"
        label={loc.settings.language}
        // Long language lists scroll inside the menu instead of running off the window.
        className="max-h-80 min-w-37.5 overflow-y-auto"
        trigger={
          <Button
            onClick={() => setIsOpen(!isOpen)}
            aria-expanded={isOpen}
            aria-haspopup="menu"
            aria-label={title}
            title={title}
            className="px-2.5 py-1.5"
          >
            <Globe />
            <LanguageFlag code={activeOption.code} />
            <span lang={activeOption.code}>{activeOption.label}</span>
            <ChevronDown className="opacity-60" />
          </Button>
        }
      >
        {supportedLanguages.map((lang) => (
          <MenuItem
            key={lang.code}
            selected={lang.code === currentLang}
            icon={<LanguageFlag code={lang.code} />}
            onClick={() => handleSelectLanguage(lang.code)}
          >
            {lang.label}
          </MenuItem>
        ))}
      </Popover>
    </div>
  );
}
