import type { Translations } from '../../../i18n';
import type { Persona, PersonaKey } from '../recapModel';
import type { StatsFormat } from '../statsFormat';

const TITLES: Record<PersonaKey, (loc: Translations) => string> = {
  night_owl: (loc) => loc.stats.personaNightOwl,
  early_bird: (loc) => loc.stats.personaEarlyBird,
  explorer: (loc) => loc.stats.personaExplorer,
  loyalist: (loc) => loc.stats.personaLoyalist,
  on_repeat: (loc) => loc.stats.personaOnRepeat,
  audiophile: (loc) => loc.stats.personaAudiophile,
  tempo_tinkerer: (loc) => loc.stats.personaTempoTinkerer,
  album_purist: (loc) => loc.stats.personaAlbumPurist,
  shuffle_spirit: (loc) => loc.stats.personaShuffleSpirit,
  marathoner: (loc) => loc.stats.personaMarathoner,
};

export function personaTitle(loc: Translations, key: PersonaKey): string {
  return TITLES[key](loc);
}

/** The number that justifies a persona, as text ("42%", "5", "3 h 20 min"). */
export function personaValue(persona: Persona, format: StatsFormat): string {
  switch (persona.unit) {
    case 'share':
      return format.percent(persona.value);
    case 'ms':
      return format.time(persona.value);
    case 'count':
      return format.number(persona.value);
  }
}
