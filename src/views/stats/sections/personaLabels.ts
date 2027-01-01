import type { Translations } from '../../../i18n';
import type { Persona, PersonaKey } from '../recapModel';
import type { StatsFormat } from '../statsFormat';

const TITLES: Record<PersonaKey, keyof Translations['stats']> = {
  night_owl: 'personaNightOwl',
  early_bird: 'personaEarlyBird',
  explorer: 'personaExplorer',
  loyalist: 'personaLoyalist',
  on_repeat: 'personaOnRepeat',
  audiophile: 'personaAudiophile',
  tempo_tinkerer: 'personaTempoTinkerer',
  album_purist: 'personaAlbumPurist',
  shuffle_spirit: 'personaShuffleSpirit',
  marathoner: 'personaMarathoner',
};

export function personaTitle(loc: Translations, key: PersonaKey): string {
  return loc.stats[TITLES[key]];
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
